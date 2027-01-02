import { jest } from '@jest/globals';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';

// The demo's two counting routes and the admin summary, through the real
// routers, validators and CSRF layer. The SQL itself runs in
// demo-usage.integration.test.js.

process.env.SESSION_SECRET ||= 's'.repeat(40);

const executeRaw = jest.fn();
const queryRaw = jest.fn();
const deleteMany = jest.fn();
jest.unstable_mockModule('../../server/lib/prisma.js', () => ({
  default: { $executeRaw: executeRaw, $queryRaw: queryRaw, demoVisitor: { deleteMany } },
}));

let currentUser = null;
jest.unstable_mockModule('../../server/middleware/auth.js', () => ({
  authenticateUser: (req, res, next) => {
    if (!currentUser) return res.status(401).json({ error: 'Not authenticated' });
    req.user = currentUser;
    next();
  },
}));

const { default: demoRoutes } = await import('../../server/routes/demo.js');
const { default: adminRoutes } = await import('../../server/routes/admin.js');
const { demoUsageRateLimiter } = await import('../../server/middleware/rateLimiter.js');
const { rejectUntrustedOrigin } = await import('../../server/middleware/security.js');
const { SESSION_TTL_MS, signSession } = await import('../../server/lib/session.js');

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use('/api', rejectUntrustedOrigin);
app.use('/api/demo', demoRoutes);
app.use('/api/admin', adminRoutes);

const VISITOR = '3f2b8c1e-9d4a-4c7b-8e21-5a6f7b8c9d0e';
const savedAdmins = process.env.ADMIN_IDS;
const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

beforeEach(() => {
  for (const mock of [executeRaw, queryRaw, deleteMany]) mock.mockReset().mockResolvedValue([]);
  process.env.ADMIN_IDS = '1';
  currentUser = null;
});
afterAll(() => {
  errorSpy.mockRestore();
  if (savedAdmins === undefined) delete process.env.ADMIN_IDS;
  else process.env.ADMIN_IDS = savedAdmins;
});

const activity = (body) => request(app).post('/api/demo/activity').send(body);
const login = (body) => request(app).post('/api/demo/login').send(body);
/** What was bound into the one statement that ran. */
const bound = () => executeRaw.mock.calls[0].slice(1);
const session = (iat) =>
  `session=${encodeURIComponent(signSession(JSON.stringify({ userId: 'u-5', soundcloudId: 5, iat }), process.env.SESSION_SECRET))}`;

describe('POST /api/demo/activity', () => {
  test.each([
    [{ event: 'open' }, 1, [], []],
    [{ event: 'tool-open', tool: 'combine' }, 0, ['combine'], []],
    [{ event: 'tool-run', tool: 'combine' }, 0, ['combine'], ['combine']],
    [{ event: 'connect' }, 0, [], []],
  ])('%j is recorded, signed out', async (event, opens, opened, run) => {
    const res = await activity({ visitor: VISITOR, ...event });
    expect(res.status).toBe(204);
    expect(executeRaw).toHaveBeenCalledTimes(1);
    const connectAt = event.event === 'connect' ? expect.any(Date) : null;
    expect(bound()).toEqual([VISITOR, expect.any(Date), opens, false, opened, run, connectAt]);
  });

  test('binds nothing about the sender but whether they have a session', async () => {
    await activity({ visitor: VISITOR, event: 'open', ip: '1.2.3.4', username: 'someone' })
      .set('Cookie', session(Date.now()))
      .set('User-Agent', 'Recognisable/1.0');
    expect(bound()).toEqual([VISITOR, expect.any(Date), 1, true, [], [], null]);
  });

  test('an expired or forged session is no session', async () => {
    await activity({ visitor: VISITOR, event: 'open' }).set('Cookie', session(Date.now() - SESSION_TTL_MS - 1));
    await activity({ visitor: VISITOR, event: 'open' }).set('Cookie', 'session=x.y');
    expect(executeRaw.mock.calls.map((call) => call[4])).toEqual([false, false]);
  });

  test.each([
    ['no body', undefined],
    ['no visitor', { event: 'open' }],
    ['a visitor that is not a random UUID', { visitor: 'cole', event: 'open' }],
    ['a list of visitors', { visitor: [VISITOR], event: 'open' }],
    ['an unknown event', { visitor: VISITOR, event: 'login' }],
    ['a list of events', { visitor: VISITOR, event: ['open'] }],
    ['a tool event with no tool', { visitor: VISITOR, event: 'tool-run' }],
    ['an unknown tool', { visitor: VISITOR, event: 'tool-run', tool: 'dashboard' }],
    ['a list of tools', { visitor: VISITOR, event: 'tool-run', tool: ['combine'] }],
    ['a tool on another event', { visitor: VISITOR, event: 'open', tool: 'combine' }],
  ])('%s is a 400, and nothing is written', async (_label, body) => {
    expect((await activity(body)).status).toBe(400);
    expect(executeRaw).not.toHaveBeenCalled();
  });

  test('a cross-site form or a foreign origin is refused', async () => {
    const form = await request(app).post('/api/demo/activity').type('form').send(`visitor=${VISITOR}&event=open`);
    expect(form.status).toBe(400);
    const foreign = await activity({ visitor: VISITOR, event: 'open' }).set('Origin', 'https://evil.example');
    expect(foreign.status).toBe(403);
    expect(executeRaw).not.toHaveBeenCalled();
  });

  test('a database failure is a 500 with no detail', async () => {
    executeRaw.mockRejectedValue(new Error('relation "demo_visitors" does not exist'));
    const res = await activity({ visitor: VISITOR, event: 'open' });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Could not record demo activity' });
  });
});

describe('POST /api/demo/login', () => {
  test('needs a session', async () => {
    expect((await login({ visitor: VISITOR })).status).toBe(401);
    expect(executeRaw).not.toHaveBeenCalled();
  });

  test('checks the visitor against the account of the session, not of the request', async () => {
    currentUser = { id: 'u-5', soundcloudId: 5 };
    expect((await login({ visitor: VISITOR, userId: 'u-victim' })).status).toBe(204);
    expect(bound()).toEqual([VISITOR, 'u-5']);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  test("an admin's own visit is dropped instead of counted", async () => {
    currentUser = { id: 'u-admin', soundcloudId: 1 };
    expect((await login({ visitor: VISITOR })).status).toBe(204);
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: VISITOR } });
    expect(executeRaw).not.toHaveBeenCalled();
  });

  test('a visitor that is not a random UUID is a 400', async () => {
    currentUser = { id: 'u-5', soundcloudId: 5 };
    expect((await login({ visitor: 'x' })).status).toBe(400);
    expect((await login({})).status).toBe(400);
    expect(executeRaw).not.toHaveBeenCalled();
  });
});

test('both routes validate before they limit, and limit before they write', () => {
  for (const [path, first] of [['/activity', undefined], ['/login', 'authenticateUser']]) {
    const handlers = demoRoutes.stack.find((layer) => layer.route?.path === path).route.stack.map((s) => s.handle);
    const names = handlers.map((handler) => handler.name);
    if (first) expect(names[0]).toBe(first);
    const limiter = handlers.indexOf(demoUsageRateLimiter);
    expect(names.indexOf('handleValidationErrors')).toBeGreaterThan(-1);
    expect(names.indexOf('handleValidationErrors')).toBeLessThan(limiter);
    expect(limiter).toBe(handlers.length - 2);
  }
});

describe('GET /api/admin/demo/summary', () => {
  const get = (period = '7d') => request(app).get(`/api/admin/demo/summary?period=${period}`);

  test('is 401 signed out and 403 for a non-admin, with no query', async () => {
    expect((await get()).status).toBe(401);
    currentUser = { id: 'u-5', soundcloudId: 5 };
    expect((await get()).status).toBe(403);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  test('answers the counts, the shares and a zero-filled day for every day', async () => {
    currentUser = { id: 'u-admin', soundcloudId: 1 };
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    queryRaw
      .mockResolvedValueOnce([{ stage: 'ran', people: 4, opens: 5, connected: 2, logged_in: 1, new_accounts: 1 }])
      .mockResolvedValueOnce([{ tool: 'combine', opened: 4, ran: 4, logged_in: 1 }])
      .mockResolvedValueOnce([{ day: today, people: 4, logged_in: 1 }])
      .mockResolvedValueOnce([{ people: 2 }])
      .mockResolvedValueOnce([{ since: today, total: 10, from_demo: 1 }]);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      period: '7d',
      since: today.toISOString(),
      people: 4,
      opens: 5,
      signedIn: 2,
      loggedIn: { count: 1, share: 0.25 },
      left: { count: 3, share: 0.75 },
      accounts: { total: 10, fromDemo: 1, share: 0.1 },
    });
    expect(res.body.daily).toHaveLength(7);
    expect(res.body.daily.reduce((n, day) => n + day.people, 0)).toBe(4);
  });

  test('a database failure is a 500 with no detail', async () => {
    currentUser = { id: 'u-admin', soundcloudId: 1 };
    queryRaw.mockRejectedValue(new Error('relation "demo_visitors" does not exist'));
    const res = await get();
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to fetch demo usage' });
  });
});
