import { genreLabel } from "@/lib/genres";
import { growthRoutes, type GrowthState, startingGrowth } from "@/lib/demo/growth";
import {
  DEMO_USER,
  type DemoPerson,
  type DemoPlaylist,
  type DemoRepost,
  type DemoTrack,
  FOLLOWER_IDS,
  FOLLOWING_IDS,
  LIKED_IDS,
  LIKED_PLAYLIST_IDS,
  OWN_PLAYLISTS,
  PEOPLE,
  RECENTLY_PLAYED_IDS,
  REPOSTS,
  TRACKS,
  daysAgoIso,
  foreignPlaylist,
  likesOf,
  personById,
  playlistLink,
  playlistsOf,
  recentActivity,
  trackById,
  trackLink,
} from "@/lib/demo/library";
import { DEMO_STATE_KEY } from "@/lib/demo/mode";
import { type Reply, type Route, idList, isBlocked, num, ok, refuse, str } from "@/lib/demo/routes";
import { demoTool, recordDemoTool } from "@/lib/demo/usage";

/**
 * The API of the demo, in the browser.
 *
 * `apiFetch` hands every request here while the demo is on. A route answers in
 * the shape the Express route of the same path does, from a small copy of a
 * library that lives in sessionStorage. Nothing in this file calls `fetch`,
 * and a path it does not know is refused, so a new page that forgets about
 * the demo shows an error instead of reaching the real API. That a tool was
 * run, and which, is counted by `lib/demo/usage.ts`; the request is not.
 */

export interface DemoState extends GrowthState {
  nextId: number;
  playlists: DemoPlaylist[];
  likes: number[];
  followings: number[];
  reposts: DemoRepost[];
}

const MAX_TRACKS = 500;
const READ_DELAY_MS = 140;
const WRITE_DELAY_MS = 450;

const startingState = (): DemoState => ({
  nextId: 990_000_001,
  playlists: structuredClone(OWN_PLAYLISTS),
  likes: [...LIKED_IDS],
  followings: [...FOLLOWING_IDS],
  reposts: structuredClone(REPOSTS),
  ...startingGrowth(Date.now()),
});

let memory: DemoState | null = null;

function loadState(): DemoState {
  try {
    const stored = window.sessionStorage.getItem(DEMO_STATE_KEY);
    if (stored) return JSON.parse(stored) as DemoState;
    memory = null;
  } catch {
    // No storage, or not JSON: carry on in memory.
  }
  memory ??= startingState();
  return memory;
}

function saveState(state: DemoState): void {
  memory = state;
  try {
    window.sessionStorage.setItem(DEMO_STATE_KEY, JSON.stringify(state));
  } catch {
    // Kept in memory for this page load.
  }
}

/* ── Shapes ── */

const NOT_IN_DEMO = "The demo can only open its own sample links. Connect with SoundCloud to use any link.";

const tracksOf = (ids: number[]) => ids.map(trackById).filter((track) => track !== undefined);

const summary = (playlist: DemoPlaylist) => ({
  id: playlist.id,
  kind: "playlist",
  title: playlist.title,
  track_count: playlist.trackIds.length,
  artwork_url: null,
  coverUrl: "",
  user: { id: DEMO_USER.id, username: DEMO_USER.username },
});

const foreignSummary = (id: number) => {
  const found = foreignPlaylist(id);
  if (!found) return null;
  const { owner, playlist } = found;
  return {
    ...summary(playlist),
    artwork_url: trackById(playlist.trackIds[0])?.artwork_url ?? null,
    permalink_url: playlistLink(owner, playlist),
    user: { id: owner.id, username: owner.username },
  };
};

const detail = (playlist: DemoPlaylist, allAccess: boolean) => {
  const tracks = tracksOf(playlist.trackIds);
  return { ...summary(playlist), tracks: allAccess ? tracks : tracks.filter((track) => !isBlocked(track)) };
};

const notFound = (id: number) =>
  refuse(404, "This playlist no longer exists in the demo.", { code: "PLAYLIST_NOT_FOUND", playlistId: id });

const ownPlaylist = (state: DemoState, id: number) => state.playlists.find((playlist) => playlist.id === id);

function create(state: DemoState, title: string, trackIds: number[]): DemoPlaylist {
  const playlist = { id: state.nextId++, title: title.trim() || "Untitled playlist", trackIds };
  state.playlists.unshift(playlist);
  return playlist;
}

/** A created playlist in a reply. No link: it exists only in this tab. */
const ref = (playlist: DemoPlaylist) => ({
  id: playlist.id,
  title: playlist.title,
  trackCount: playlist.trackIds.length,
});

/** Adds what is not there yet, up to SoundCloud's 500, and says what happened. */
function append(playlist: DemoPlaylist, ids: number[]) {
  const present = new Set(playlist.trackIds);
  const fresh = [...new Set(ids)].filter((id) => !present.has(id));
  const added = fresh.slice(0, Math.max(0, MAX_TRACKS - playlist.trackIds.length));
  playlist.trackIds.push(...added);
  return { added: added.length, noRoom: fresh.length - added.length, alreadyPresent: ids.length - fresh.length };
}

/** "Create a playlist from these, or add them to one": four tools end here. */
function createOrAppend(state: DemoState, trackIds: number[], title: string, targetId: number): Reply {
  const ids = [...new Set(trackIds)];
  if (ids.length === 0) return refuse(400, "No tracks to add.");
  if (!targetId) {
    const playlist = create(state, title, ids);
    return ok({ playlistId: playlist.id, playlist: ref(playlist), totalTracks: ids.length });
  }
  const target = ownPlaylist(state, targetId);
  if (!target) return notFound(targetId);
  const existingTrackCount = target.trackIds.length;
  const { added } = append(target, ids);
  return ok({
    playlist: { id: target.id, title: target.title },
    totalTracks: target.trackIds.length,
    addedCount: added,
    existingTrackCount,
  });
}

/** One page of a list, with a cursor the pages send back as `next`. */
function cursorPage<T>(items: T[], query: URLSearchParams, fallback: number) {
  const next = query.get("next");
  const cursor = next ? new URL(next).searchParams : query;
  const limit = num(cursor.get("limit")) || fallback;
  const offset = num(cursor.get("offset"));
  const more = offset + limit < items.length;
  return {
    collection: items.slice(offset, offset + limit),
    next_href: more ? `https://demo.invalid/next?limit=${limit}&offset=${offset + limit}` : null,
    total: items.length,
  };
}

/** A page of the demo account's playlists, for the two tools that walk them all. */
function playlistPage(state: DemoState, query: URLSearchParams) {
  const limit = num(query.get("limit")) || 20;
  const offset = num(query.get("offset"));
  const playlists = state.playlists.slice(offset, offset + limit);
  return {
    playlists,
    page: {
      limit,
      offset,
      returned: playlists.length,
      total: state.playlists.length,
      hasMore: offset + limit < state.playlists.length,
      from: playlists.length ? offset + 1 : 0,
      to: offset + playlists.length,
      stale: false,
      truncated: false,
    },
  };
}

function audit(playlist: DemoPlaylist) {
  const tracks = tracksOf(playlist.trackIds).filter((track) => !isBlocked(track));
  const count = (test: (track: DemoTrack) => boolean) => tracks.filter(test).length;
  return {
    id: playlist.id,
    title: playlist.title,
    trackCount: tracks.length,
    summary: {
      totalTracks: tracks.length,
      duplicateTracks: tracks.length - new Set(tracks.map((track) => track.id)).size,
      unavailableTracks: count((track) => track.access !== "playable"),
      directDownloads: count((track) => track.downloadable),
      purchaseLinks: count((track) => track.purchase_url !== null),
      nearCap: tracks.length >= 450,
    },
  };
}

/* ── Search ── */

const words = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** The five tracks sharing the most words with `query`, if they share enough. */
function searchTracks(query: string): DemoTrack[] {
  const wanted = [...new Set(words(query).filter((word) => word !== "and"))];
  if (wanted.length === 0) return [];
  return TRACKS.map((track) => {
    const has = new Set(words(`${track.user.username} ${track.title}`));
    return { track, score: wanted.filter((word) => has.has(word)).length / wanted.length };
  })
    .filter(({ score }) => score >= 0.6)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ track }) => track);
}

/** "drum-and-bass", "Drum & Bass" and "drum bass" are one genre. */
const genreKey = (text: string) => words(text).filter((word) => word !== "and").join(" ");

function inGenres(track: DemoTrack, wanted: string): boolean {
  const own = genreKey(track.genre);
  return wanted
    .split(",")
    .map((genre) => genreKey(genreLabel(genre.trim())))
    .filter(Boolean)
    .some((genre) => genre === "electronic" || own.includes(genre) || genre.includes(own));
}

/* ── Links ── */

const asTrack = (track: DemoTrack) => ({ ...track, type: "track", username: track.user.username, duration_ms: track.duration });

const asUser = (person: DemoPerson) => ({ ...person, type: "user" });

function resolveLink(url: string) {
  const bare = url.trim().split(/[?#]/)[0].replace(/\/+$/, "");
  const track = TRACKS.find((candidate) => trackLink(candidate) === bare || candidate.permalink_url === url.trim());
  if (track) return asTrack(track);
  const owner = PEOPLE.find((person) => bare === person.permalink_url || bare.startsWith(`${person.permalink_url}/`));
  if (!owner) return null;
  if (bare === owner.permalink_url) return asUser(owner);
  const playlist = playlistsOf(owner).find((candidate) => playlistLink(owner, candidate) === bare);
  const found = playlist && foreignSummary(playlist.id);
  return found
    ? { ...found, type: "playlist", username: owner.username, genre: owner.genre, tag_list: `"${owner.genre}"`, likes_count: 86, reposts_count: 7, created_at: "2026-10-02T00:00:00.000Z" }
    : null;
}

/* ── Routes ── */

const json = JSON.stringify;

const routes: Route<DemoState>[] = [
  ["GET", "/api/me", ({ state }) =>
    ok({
      ...DEMO_USER,
      followers_count: FOLLOWER_IDS.length,
      followings_count: state.followings.length,
      likes_count: state.likes.length,
      public_favorites_count: state.likes.length,
      track_count: 0,
      playlist_count: state.playlists.length,
    })],
  ["GET", "/api/dashboard/summary", ({ state }) =>
    ok({
      followers_count: FOLLOWER_IDS.length,
      followings_count: state.followings.length,
      likes_count: state.likes.length,
      playlist_count: state.playlists.length,
    })],

  /* Playlists */
  ["GET", "/api/playlists", ({ state }) => ok({ collection: state.playlists.map(summary), total: state.playlists.length })],
  ["GET", "/api/playlists/covers", ({ state, query }) => {
    const covers: Record<string, string[]> = {};
    for (const id of (query.get("ids") ?? "").split(",").map(Number)) {
      const playlist = ownPlaylist(state, id);
      if (playlist) covers[id] = tracksOf(playlist.trackIds.slice(0, 4)).map((track) => track.artwork_url);
    }
    return ok({ covers, failed: [], rateLimited: false });
  }],
  ["GET", "/api/playlists/search-tracks", ({ state, query }) => {
    const keywords = [...new Set((query.get("q") ?? "").split(",").map((term) => term.trim().toLowerCase()).filter(Boolean))];
    const one = num(query.get("playlistId"));
    const single = one ? ownPlaylist(state, one) : undefined;
    if (one && !single) return notFound(one);
    const walk = playlistPage(state, query);
    const playlists = single ? [single] : walk.playlists;
    const matches = playlists.flatMap((playlist) =>
      tracksOf(playlist.trackIds).flatMap((track, position) => {
        const inTitle = keywords.find((keyword) => track.title.toLowerCase().includes(keyword));
        const keyword = inTitle ?? keywords.find((candidate) => track.user.username.toLowerCase().includes(candidate));
        return keyword
          ? [{
              trackId: track.id,
              title: track.title,
              artist: track.user.username,
              artwork_url: track.artwork_url,
              permalink_url: track.permalink_url,
              duration: track.duration,
              position,
              playlistId: playlist.id,
              playlistTitle: playlist.title,
              keyword,
              matchedIn: inTitle ? "title" : "artist",
            }]
          : [];
      }),
    );
    return ok({
      keywords,
      matches,
      stats: {
        playlistsSearched: playlists.length,
        tracksScanned: playlists.reduce((n, playlist) => n + playlist.trackIds.length, 0),
        matchCount: matches.length,
        uniqueTrackCount: new Set(matches.map((match) => match.trackId)).size,
        playlistsFailed: 0,
      },
      failed: [],
      capped: false,
      page: single ? null : walk.page,
    });
  }],
  ["POST", "/api/playlists/tracks/bulk-remove", ({ state, body }) => {
    const items = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
    let removedTotal = 0;
    const results = items.map((item) => {
      const playlistId = num(item.playlistId);
      const playlist = ownPlaylist(state, playlistId);
      if (!playlist) return { playlistId, status: "error", removed: 0, error: "Could not update this playlist" };
      const gone = new Set(idList(item.trackIds));
      const before = playlist.trackIds.length;
      playlist.trackIds = playlist.trackIds.filter((id) => !gone.has(id));
      const removed = before - playlist.trackIds.length;
      removedTotal += removed;
      return { playlistId, status: removed ? "success" : "skipped", removed, remaining: playlist.trackIds.length, title: playlist.title };
    });
    return ok({ results, removedTotal });
  }],
  ["POST", "/api/playlists/tracks/bulk-add", ({ state, body }) => {
    const target = ownPlaylist(state, num(body.targetPlaylistId));
    if (!target) return notFound(num(body.targetPlaylistId));
    const outcome = append(target, idList(body.trackIds));
    return ok({ targetPlaylistId: target.id, targetTitle: target.title, ...outcome, total: target.trackIds.length });
  }],
  ["POST", "/api/playlists/compare", ({ state, body }) => {
    const a = ownPlaylist(state, num(body.playlistAId));
    const b = ownPlaylist(state, num(body.playlistBId));
    if (!a) return notFound(num(body.playlistAId));
    if (!b) return notFound(num(body.playlistBId));
    if (a === b) return refuse(400, "Choose two different playlists to compare");
    const idsA = new Set(a.trackIds);
    const idsB = new Set(b.trackIds);
    const tracksA = tracksOf([...idsA]);
    const tracksB = tracksOf([...idsB]);
    const overlap = tracksA.filter((track) => idsB.has(track.id));
    const uniqueToA = tracksA.filter((track) => !idsB.has(track.id));
    const uniqueToB = tracksB.filter((track) => !idsA.has(track.id));
    const union = overlap.length + uniqueToA.length + uniqueToB.length;
    return ok({
      summary: {
        playlistA: { id: a.id, title: a.title, trackCount: tracksA.length },
        playlistB: { id: b.id, title: b.title, trackCount: tracksB.length },
        overlapCount: overlap.length,
        uniqueToACount: uniqueToA.length,
        uniqueToBCount: uniqueToB.length,
        overlapPercent: union ? Math.round((overlap.length / union) * 100) : 0,
      },
      overlap,
      uniqueToA,
      uniqueToB,
    });
  }],
  ["POST", "/api/playlists/merge", ({ state, body }) => {
    const sources: DemoPlaylist[] = [];
    for (const id of idList(body.sourcePlaylistIds)) {
      const playlist = ownPlaylist(state, id);
      if (!playlist) return notFound(id);
      sources.push(playlist);
    }
    const all = sources.flatMap((playlist) => playlist.trackIds);
    const mergeable = [...new Set(all.filter((id) => !isBlocked(trackById(id))))];
    const targetId = num(body.targetPlaylistId);
    const target = targetId ? ownPlaylist(state, targetId) : undefined;
    if (targetId && !target) return notFound(targetId);

    const existingTrackCount = target?.trackIds.length;
    const addedCount = target ? append(target, mergeable).added : undefined;
    const merged = target ?? create(state, str(body.title) || "Merged Playlist", mergeable);

    // As on the server: a playlist is deleted only if all of it was copied.
    const deletedPlaylistIds: number[] = [];
    let deleteErrors: Array<{ id: number; error: string }> = [];
    if (body.deleteAfterMerge === true) {
      const copied = new Set(merged.trackIds);
      const missing = sources.map((playlist) => new Set(playlist.trackIds.filter((id) => !copied.has(id))).size);
      if (missing.some((n) => n > 0)) {
        deleteErrors = sources.map((playlist, i) => ({
          id: playlist.id,
          error: missing[i]
            ? `Kept: ${missing[i]} of its tracks ${missing[i] === 1 ? "was" : "were"} not copied`
            : "Kept: another playlist in this merge was not fully copied",
        }));
      } else {
        deletedPlaylistIds.push(...sources.filter((playlist) => playlist !== merged).map((playlist) => playlist.id));
        state.playlists = state.playlists.filter((playlist) => !deletedPlaylistIds.includes(playlist.id));
      }
    }
    return ok({
      playlist: ref(merged),
      deletedPlaylistIds: deletedPlaylistIds.length ? deletedPlaylistIds : undefined,
      deleteErrors: deleteErrors.length ? deleteErrors : undefined,
      stats: {
        sourcePlaylists: sources.length,
        fetchedTotal: all.length,
        acceptedTotal: mergeable.length,
        uniqueBeforeCap: mergeable.length,
        existingTrackCount,
        addedCount,
        totalTracks: merged.trackIds.length,
        finalCount: merged.trackIds.length,
      },
    });
  }],
  ["POST", "/api/playlists/from-likes", ({ state, body }) =>
    createOrAppend(state, idList(body.trackIds), str(body.title) || "My Liked Tracks", num(body.targetPlaylistId))],
  ["POST", "/api/playlists/transfer-track", ({ state, body }) => {
    const trackId = num(body.trackId);
    const target = ownPlaylist(state, num(body.targetPlaylistId));
    if (!target) return notFound(num(body.targetPlaylistId));
    if (target.trackIds.includes(trackId)) {
      return body.action === "duplicate"
        ? ok({ ok: true, noop: true, targetTitle: target.title, message: `Already in "${target.title}"` })
        : refuse(400, `This track is already in "${target.title}"`, { ok: false });
    }
    if (body.action === "move") {
      const source = ownPlaylist(state, num(body.sourcePlaylistId));
      if (!source) return notFound(num(body.sourcePlaylistId));
      source.trackIds = source.trackIds.filter((id) => id !== trackId);
    }
    append(target, [trackId]);
    return ok({ ok: true, targetTitle: target.title });
  }],
  ["POST", "/api/playlists/clone", ({ state, body }) => {
    const source = resolveLink(str(body.url));
    if (!source) return refuse(400, NOT_IN_DEMO);
    if (source.type !== "playlist") return refuse(400, "URL must point to a playlist.");
    const found = foreignPlaylist(source.id)!;
    const all = found.playlist.trackIds;
    const ids = all.filter((id) => !isBlocked(trackById(id)));
    const copy = create(state, str(body.title) || `Clone of ${found.playlist.title}`, ids);
    return ok({
      playlist: ref(copy),
      stats: { totalTracks: ids.length, sourceTracks: all.length, copiedTracks: ids.length, verified: true },
    });
  }],
  ["GET", "/api/playlists/:id", ({ state, params, query }) => {
    const playlist = ownPlaylist(state, num(params.id));
    return playlist ? ok(detail(playlist, query.get("access") === "all")) : notFound(num(params.id));
  }],
  ["PUT", "/api/playlists/:id", ({ state, params, body }) => {
    const playlist = ownPlaylist(state, num(params.id));
    if (!playlist) return notFound(num(params.id));
    playlist.trackIds = idList(body.tracks);
    return ok(detail(playlist, true));
  }],
  ["GET", "/api/library/audit", ({ state, query }) => {
    const { playlists, page } = playlistPage(state, query);
    const audited = playlists.map(audit);
    const sum = (pick: (row: (typeof audited)[number]["summary"]) => number) => audited.reduce((n, row) => n + pick(row.summary), 0);
    return ok({
      playlists: audited,
      page,
      failed: [],
      summary: {
        playlists: audited.length,
        tracks: sum((row) => row.totalTracks),
        duplicates: sum((row) => row.duplicateTracks),
        unavailable: sum((row) => row.unavailableTracks),
        directDownloads: sum((row) => row.directDownloads),
        purchaseLinks: sum((row) => row.purchaseLinks),
        nearCap: sum((row) => (row.nearCap ? 1 : 0)),
      },
    });
  }],

  /* Likes */
  ["GET", "/api/likes", ({ state }) => ok({ collection: tracksOf(state.likes), total: state.likes.length, total_results: state.likes.length })],
  ["GET", "/api/likes/paged", ({ state, query }) => ok(cursorPage(tracksOf(state.likes), query, 200))],
  ["GET", "/api/likes/playlists", () => {
    const collection = LIKED_PLAYLIST_IDS.map(foreignSummary);
    return ok({ collection, total: collection.length });
  }],
  ["POST", "/api/likes/tracks/bulk-unlike", ({ state, body }) => {
    const ids = idList(body.trackIds);
    const gone = new Set(ids);
    state.likes = state.likes.filter((id) => !gone.has(id));
    return ok({ results: ids.map((trackId) => ({ trackId, status: "ok" })), rateLimited: false });
  }],
  ["POST", "/api/likes/tracks/bulk-like", ({ state, body }) => {
    const ids = idList(body.trackIds);
    state.likes = [...new Set([...ids, ...state.likes])];
    return ok({ results: ids.map((trackId) => ({ trackId, status: "ok" })), rateLimited: false });
  }],
  ["POST", "/api/users/likes/clone", ({ state, body }) => {
    const source = resolveLink(str(body.url));
    if (!source) return refuse(400, NOT_IN_DEMO);
    const person = source.type === "user" ? personById(source.id) : undefined;
    if (!person) return refuse(400, "URL must point to a SoundCloud profile.");
    if (!state.followings.includes(person.id)) {
      return refuse(403, "You can only clone the likes of someone you follow. Follow them on SoundCloud, then try again.", { code: "NOT_FOLLOWED" });
    }
    const ids = likesOf(person).filter((id) => !isBlocked(trackById(id)));
    const playlist = create(state, str(body.title) || `${person.username} Likes`, ids);
    return ok({ playlist: ref(playlist), totalTracks: ids.length, stats: { totalTracks: ids.length, numPlaylistsCreated: 1, truncated: false } });
  }],

  /* People */
  ["GET", "/api/followings", ({ state }) => {
    const collection = state.followings.map(personById);
    return ok({ collection, total: collection.length });
  }],
  ["GET", "/api/followings/paged", ({ state, query }) => ok(cursorPage(state.followings.map(personById), query, 200))],
  ["GET", "/api/followers", () => ok({ collection: FOLLOWER_IDS.map(personById), total: FOLLOWER_IDS.length })],
  ["GET", "/api/followers/paged", ({ query }) => ok(cursorPage(FOLLOWER_IDS.map(personById), query, 200))],
  ["POST", "/api/followings/bulk-unfollow", ({ state, body }) => {
    const ids = idList(body.userIds);
    const gone = new Set(ids);
    state.followings = state.followings.filter((id) => !gone.has(id));
    return ok({ results: ids.map((userId) => ({ userId, status: "ok" })), rateLimited: false });
  }],
  ["GET", "/api/followings/:id/:shelf/paged", ({ params, query }) => {
    const person = personById(num(params.id));
    if (!person) return refuse(403, "Choose a user you follow to browse their library.");
    switch (params.shelf) {
      case "likes":
        return ok({ user: person, ...cursorPage(tracksOf(likesOf(person)), query, 50) });
      case "playlists":
        return ok({ user: person, ...cursorPage(playlistsOf(person).map((playlist) => foreignSummary(playlist.id)), query, 50) });
      case "liked-playlists": {
        const at = PEOPLE.indexOf(person);
        const liked = [3, 11, 19].map((step) => playlistsOf(PEOPLE[(at + step) % PEOPLE.length])[step % 2]);
        return ok({ user: person, ...cursorPage(liked.map((playlist) => foreignSummary(playlist.id)), query, 50) });
      }
      default:
        return null;
    }
  }],
  ["POST", "/api/followings/:id/likes/playlist", ({ state, params, body }) => {
    const person = personById(num(params.id));
    if (!person) return refuse(403, "Choose a user you follow to create from their public likes.");
    const ids = body.mode === "all" ? likesOf(person).filter((id) => !isBlocked(trackById(id))) : idList(body.trackIds);
    return createOrAppend(state, ids, str(body.title) || `${person.username} Likes`, num(body.targetPlaylistId));
  }],
  ["POST", "/api/followings/:id/playlists/clone", ({ state, body }) => {
    const prefix = str(body.titlePrefix);
    const playlists = idList(body.playlistIds).flatMap((id) => {
      const source = foreignPlaylist(id)?.playlist;
      if (!source) return [];
      const title = prefix ? `${prefix} - ${source.title}` : `Clone of ${source.title}`;
      return [ref(create(state, title, source.trackIds.filter((trackId) => !isBlocked(trackById(trackId)))))];
    });
    if (playlists.length === 0) return refuse(400, "None of the selected playlists could be cloned.");
    return ok({ playlists, stats: { numPlaylistsCreated: playlists.length } });
  }],
  ["GET", "/api/users/:urn/related", ({ params }) => {
    const person = PEOPLE.find((candidate) => candidate.urn === params.urn || String(candidate.id) === params.urn);
    return ok(PEOPLE.filter((candidate) => candidate !== person && candidate.genre === person?.genre).slice(0, 6));
  }],

  /* Reposts and the feed */
  ["GET", "/api/reposts", ({ state }) => ok({ collection: repostRows(state), total_results: state.reposts.length })],
  ["GET", "/api/reposts/paged", ({ state, query }) => {
    const limit = num(query.get("limit")) || 200;
    const offset = num(query.get("offset"));
    const rows = repostRows(state);
    return ok({ collection: rows.slice(offset, offset + limit), total: rows.length, offset, limit, has_more: offset + limit < rows.length });
  }],
  ["POST", "/api/reposts/bulk-remove", ({ state, body }) => {
    const items = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
    const key = (item: { id: unknown; resourceType: unknown }) => `${item.resourceType}:${item.id}`;
    const gone = new Set(items.map((item) => key({ id: num(item.id), resourceType: item.resourceType })));
    state.reposts = state.reposts.filter((repost) => !gone.has(key(repost)));
    return ok({ results: items.map((item) => ({ id: num(item.id), resourceType: item.resourceType, status: "ok" })) });
  }],
  ["GET", "/api/activities", ({ state, query }) => {
    const collection = recentActivity(state.followings, Date.now()).slice(0, num(query.get("limit")) || 200);
    return ok({ collection });
  }],
  ["GET", "/api/recently-played", () => ok({ collection: tracksOf(RECENTLY_PLAYED_IDS) })],

  /* Discovery and links */
  ["GET", "/api/tracks/search", ({ query }) => {
    const genres = query.get("genres") ?? "";
    const tags = query.get("tags") ?? "";
    const from = num(query.get("bpm_from"));
    const to = num(query.get("bpm_to")) || Number.POSITIVE_INFINITY;
    const found = TRACKS.filter(
      (track) =>
        !isBlocked(track) &&
        (!genres || inGenres(track, genres)) &&
        (!tags || inGenres(track, tags)) &&
        track.bpm >= from &&
        track.bpm <= to,
    );
    return ok(cursorPage(found, query, 50));
  }],
  ["POST", "/api/setlists/match", ({ body }) => {
    const entries = Array.isArray(body.entries) ? (body.entries as Array<Record<string, unknown>>) : [];
    return ok({
      results: entries.map((entry) => {
        const position = num(entry.position);
        const url = str(entry.url);
        if (!url) return { position, candidates: searchTracks(str(entry.query)) };
        const found = resolveLink(url);
        return found?.type === "track"
          ? { position, candidates: [trackById(found.id)] }
          : { position, candidates: [], error: "The demo can only open its own sample links" };
      }),
    });
  }],
  ["POST", "/api/setlists/playlist", ({ state, body }) => {
    const wanted = Array.isArray(body.tracks) ? (body.tracks as Array<Record<string, unknown>>) : [];
    const rows = wanted.map((track) => ({ id: num(track.id), label: str(track.label) }));
    const kept = rows.filter((row, i) => rows.findIndex((other) => other.id === row.id) === i);
    if (kept.length === 0) return refuse(400, "No tracks to add.");
    const playlist = create(state, str(body.title), kept.map((row) => row.id));
    return ok({
      playlist: { id: playlist.id, title: playlist.title, permalink_url: null },
      added: kept.length,
      missing: [],
      duplicates: rows.filter((row) => !kept.includes(row)),
      descriptionOmitted: 0,
    });
  }],
  ["POST", "/api/resolve", ({ body }) => {
    const url = str(body.url);
    const data = resolveLink(url);
    if (!data) return refuse(400, NOT_IN_DEMO);
    return ok({ data, meta: { version: "2", source_url: url, resolved_at: new Date().toISOString(), cached: false } });
  }],
  ["POST", "/api/resolve/batch", ({ body }) => {
    const urls = Array.isArray(body.urls) ? body.urls.map(str) : [];
    const results = urls.map((url, index) => {
      const data = resolveLink(url);
      return data ? { index, url, status: "ok", data } : { index, url, status: "error", error: "Not a sample link" };
    });
    const found = results.filter((row) => row.status === "ok").length;
    return ok({
      results,
      summary: { total: urls.length, ok: found, error: urls.length - found },
      meta: { version: "2", resolved_at: new Date().toISOString() },
    });
  }],

  ...growthRoutes,

  /* The app's own housekeeping, with nobody to keep house for */
  ["POST", "/api/events", () => ({ status: 204 })],
  ["GET", "/api/feedback/mine", () => ok({ items: [] })],
  ["POST", "/api/feedback", () => refuse(403, "The demo doesn't send feedback. Connect with SoundCloud, or email us.")],
];

function repostRows(state: DemoState) {
  const now = Date.now();
  return state.reposts.flatMap(({ id, resourceType, daysAgo }) => {
    const item = resourceType === "track" ? trackById(id) : foreignSummary(id);
    if (!item) return [];
    return [{
      id,
      urn: `soundcloud:${resourceType}s:${id}`,
      resourceType,
      title: item.title,
      user: item.user,
      artwork_url: item.artwork_url,
      permalink_url: item.permalink_url,
      created_at: daysAgoIso(daysAgo, now),
    }];
  });
}

/* ── Dispatch ── */

const table = routes.map(([method, path, handle]) => ({
  method,
  handle,
  names: [...path.matchAll(/:(\w+)/g)].map((match) => match[1]),
  pattern: new RegExp(`^${path.replace(/:\w+/g, "([^/]+)")}$`),
}));

function answer(method: string, url: URL, body: Record<string, unknown>): Reply {
  for (const route of table) {
    const match = route.method === method ? route.pattern.exec(url.pathname) : null;
    if (!match) continue;
    const params = Object.fromEntries(route.names.map((name, i) => [name, decodeURIComponent(match[i + 1])]));
    const state = loadState();
    const reply = route.handle({ state, params, query: url.searchParams, body });
    if (!reply) break;
    if (reply.status < 400) saveState(state);
    return reply;
  }
  return refuse(404, "This isn't part of the demo. Connect with SoundCloud to use it.");
}

/** Reads a visitor asked for with the tool's own button. Other reads are a page loading. */
const RUN_READS = ["/api/library/audit", "/api/playlists/search-tracks", "/api/tracks/search"];

/** Whether an answered request means the tool on screen was run, not just opened. */
function isRun(method: string, pathname: string): boolean {
  if (method !== "GET") return pathname !== "/api/events";
  // Health Check reads the chosen playlist to check it; other tools read one to list it.
  return RUN_READS.includes(pathname) || (/^\/api\/playlists\/\d+$/.test(pathname) && demoTool() === "playlist-health-check");
}

const wait = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });

/** `apiFetch` while the demo is on. A short wait keeps loading states honest. */
export async function demoFetch(path: string, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  await wait(method === "GET" ? READ_DELAY_MS : WRITE_DELAY_MS, init?.signal);
  let body: Record<string, unknown> = {};
  if (typeof init?.body === "string") body = JSON.parse(init.body) ?? {};
  const url = new URL(path, "https://demo.invalid");
  const reply = answer(method, url, body);
  if (reply.status < 400 && isRun(method, url.pathname)) recordDemoTool("tool-run");
  return new Response(reply.status === 204 ? null : json(reply.body), {
    status: reply.status,
    headers: { "Content-Type": "application/json" },
  });
}
