import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

/**
 * Playlist titles used to be HTML-escaped on the way in, so "Drum & Bass" was
 * saved on SoundCloud as "Drum &amp; Bass". A title is plain text: it leaves
 * the validators, and reaches SoundCloud, exactly as typed.
 */

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
process.env.NODE_ENV = 'development'; // disables rate limiters

const getPlaylistWithTracks = jest.fn();
const addTracksToPlaylist = jest.fn();
const getFollowings = jest.fn();
const createPlaylist = jest.fn();

jest.unstable_mockModule('../../server/lib/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../server/lib/pacing.js', () => ({
  SC_WRITE_PACING_MS: 0,
  SC_PLAYLIST_PACING_MS: 0,
  SC_BULK_PACING_MS: 0,
  SC_READ_CONCURRENCY: 5,
  sleep: jest.fn(async () => {}),
  mapWithConcurrency: async (items, _l, fn) => Promise.all(items.map(fn)),
}));
jest.unstable_mockModule('../../server/lib/soundcloud-client.js', () => ({
  soundcloudClient: { getPlaylistWithTracks, addTracksToPlaylist, getFollowings, createPlaylist },
  fetchWithTimeout: jest.fn(async () => ({ ok: false, status: 503 })),
}));
jest.unstable_mockModule('../../server/lib/analytics.js', () => ({
  logOperation: jest.fn(),
  startOperationTimer: () => () => 42,
  extractClientInfo: () => ({}),
  getAnalyticsWriteHealth: () => ({ status: 'ok' }),
  instrumentRead: () => (req, res, next) => next(),
}));
jest.unstable_mockModule('../../server/lib/enrichment.js', () => ({
  piggybackEnrichment: jest.fn(),
}));
jest.unstable_mockModule('../../server/middleware/auth.js', () => ({
  authenticateUser: (req, res, next) => {
    req.user = { id: 'user-a', soundcloudId: 111 };
    req.accessToken = 'at';
    req.refreshToken = 'rt';
    next();
  },
}));

const {
  validateMergePlaylists,
  validateUpdatePlaylist,
  validateCreateFromLikes,
  validateCreateFromFollowedLikes,
  validateCloneFollowedPlaylists,
} = await import('../../server/middleware/validation.js');
const { default: apiRoutes } = await import('../../server/routes/api.js');
const { requestCache } = await import('../../server/lib/request-cache.js');

afterAll(() => { process.env.NODE_ENV = ORIGINAL_NODE_ENV; });

const TITLE = `Drum & Bass 90's / "Live" <VIP>`;

/** Runs the real validator chain, then echoes the body the route would see. */
function validate(validator, body) {
  const app = express();
  app.use(express.json());
  app.post('/t/:id', ...validator, (req, res) => res.json(req.body));
  return request(app).post('/t/1').send(body);
}

// `body` is valid without the title, so only the title can fail a request.
const FIELDS = [
  ['merge playlists', validateMergePlaylists, 'title', { sourcePlaylistIds: [2, 3], targetPlaylistId: 4 }],
  ['update playlist', validateUpdatePlaylist, 'title', { tracks: [5, 6] }],
  ['create from likes', validateCreateFromLikes, 'title', { trackIds: [5, 6], targetPlaylistId: 4 }],
  ["copy a followed user's likes", validateCreateFromFollowedLikes, 'title', { mode: 'all', targetPlaylistId: 4 }],
  ['clone followed playlists', validateCloneFollowedPlaylists, 'titlePrefix', { playlistIds: [2] }],
];

describe.each(FIELDS)('%s: the title is plain text', (_name, validator, field, body) => {
  const label = field === 'title' ? 'Title' : 'Title prefix';
  const messages = (res) => res.body.details.filter((d) => d.field === field).map((d) => d.message);

  test('punctuation comes through unchanged', async () => {
    const res = await validate(validator, { ...body, [field]: TITLE });
    expect(res.status).toBe(200);
    expect(res.body[field]).toBe(TITLE);
  });

  test('control characters are removed and the ends are trimmed', async () => {
    const res = await validate(validator, { ...body, [field]: '  Drum\u0000 & \u0007Bass\u001B ' });
    expect(res.status).toBe(200);
    expect(res.body[field]).toBe('Drum & Bass');
  });

  test('an array is refused', async () => {
    const res = await validate(validator, { ...body, [field]: ['Mix'] });
    expect(res.status).toBe(400);
    expect(messages(res)).toEqual([`${label} must be text`]);
  });

  test.each([['spaces', '   '], ['control characters', '\u0000\u0007']])(
    'a title of only %s is refused',
    async (_kind, blank) => {
      const res = await validate(validator, { ...body, [field]: blank });
      expect(res.status).toBe(400);
      expect(messages(res)).toEqual([`${label} must be between 1 and 200 characters`]);
    },
  );

  test('200 characters pass, 201 are refused', async () => {
    const longest = '&'.repeat(200);
    const ok = await validate(validator, { ...body, [field]: longest });
    expect(ok.status).toBe(200);
    expect(ok.body[field]).toBe(longest);

    const over = await validate(validator, { ...body, [field]: `${longest}&` });
    expect(over.status).toBe(400);
    expect(messages(over)).toEqual([`${label} must be between 1 and 200 characters`]);
  });

  test('it stays optional', async () => {
    const res = await validate(validator, body);
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty(field);
  });
});

describe('the title sent to SoundCloud when a route creates a playlist', () => {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);

  beforeEach(() => {
    requestCache.invalidateUser('user-a');
    getPlaylistWithTracks.mockReset().mockImplementation(async (at, rt, id) => ({
      id,
      title: 'Rock & Roll',
      track_count: 1,
      tracks: [{ id: id * 10, streamable: true }],
    }));
    addTracksToPlaylist.mockReset().mockResolvedValue({ id: 99 });
    getFollowings.mockReset().mockResolvedValue([{ id: 77, username: 'friend' }]);
    createPlaylist.mockReset().mockImplementation(async (at, rt, title) => ({
      id: 99, title, permalink_url: 'https://sc/99',
    }));
  });

  test.each([
    ['merge', '/api/playlists/merge', { sourcePlaylistIds: [2, 3], title: TITLE }, TITLE],
    ['from likes', '/api/playlists/from-likes', { trackIds: [5, 6], title: TITLE }, TITLE],
    ["a followed user's likes", '/api/followings/77/likes/playlist', { mode: 'selected', trackIds: [5, 6], title: TITLE }, TITLE],
    ['followed playlists', '/api/followings/77/playlists/clone', { playlistIds: [2], titlePrefix: TITLE }, `${TITLE} - Rock & Roll`],
  ])('%s', async (_name, path, body, expected) => {
    const res = await request(app).post(path).send(body);

    expect(res.status).toBe(200);
    expect(createPlaylist).toHaveBeenCalledTimes(1);
    expect(createPlaylist.mock.calls[0][2]).toBe(expected);
  });
});
