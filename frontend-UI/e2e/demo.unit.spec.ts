import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { apiFetch, apiFetchJson } from "../src/lib/api";
import { demoFetch } from "../src/lib/demo/backend";
import { FOLLOWER_IDS, OWN_PLAYLISTS, SAMPLE_LINKS, SAMPLE_TRACKLIST, TRACKS } from "../src/lib/demo/library";
import { demoHref, endDemo, isDemo, isDemoOnlyLink, startDemo } from "../src/lib/demo/mode";
import { SONG_LISTS } from "../src/lib/demo/songs";
import { countByFilter, downloadStatus } from "../src/lib/download-status";
import { parseSetlist, rankCandidates, searchQuery } from "../src/lib/setlist";

/**
 * The demo's own API (`src/lib/demo/`), called the way the pages call it.
 * The promise under test: with the demo on, nothing reaches the network, and
 * what a visitor does changes only their copy of the sample library.
 */

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

class MemoryStorage {
  private items = new Map<string, string>();
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, value);
  removeItem = (key: string) => void this.items.delete(key);
}

let requests: string[] = [];
const realFetch = globalThis.fetch;

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "viewport-independent unit tests");
  requests = [];
  Object.assign(globalThis, {
    window: { sessionStorage: new MemoryStorage() },
    fetch: async (url: unknown) => {
      requests.push(String(url));
      return new Response("{}");
    },
  });
  startDemo();
});

test.afterEach(() => {
  expect(requests, "the demo must not send requests").toEqual([]);
  globalThis.fetch = realFetch;
  Reflect.deleteProperty(globalThis, "window");
});

const get = (url: string) => apiFetchJson<Json>(url);
const send = (method: string, url: string, body: unknown) =>
  apiFetchJson<Json>(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const post = (url: string, body: unknown) => send("POST", url, body);
const playlistNamed = async (title: string) =>
  (await get("/api/playlists")).collection.find((playlist: Json) => playlist.title === title) as Json;

test("a path the demo does not know is refused, never forwarded", async () => {
  for (const [method, url] of [["GET", "/api/admin/users"], ["POST", "/api/auth/disconnect"], ["DELETE", "/api/auth/account"], ["GET", "/api/followings/1/nothing/paged"]]) {
    const response = await apiFetch(url, { method });
    expect(response.status, url).toBeGreaterThanOrEqual(400);
    expect((await response.json()).error).toEqual(expect.any(String));
  }
  await expect(post("/api/feedback", { message: "hi" })).rejects.toThrow(/demo doesn't send feedback/);
});

// Every address a page asks for, read from the source, so that a new call
// without an answer here is noticed. The admin-only tools are not in the demo.
test("every API path the pages call has an answer or a reason", async () => {
  const src = path.join(__dirname, "..", "src");
  const files = (fs.readdirSync(src, { recursive: true }) as string[]).filter(
    (file) => /\.tsx?$/.test(file) && !/(^|\/)(admin|demo|sort|sort-likes|split-by-genre|rekordbox-gaps)\//.test(file),
  );
  const called = new Set<string>();
  for (const file of files) {
    const text = fs.readFileSync(path.join(src, file), "utf8");
    for (const match of text.matchAll(/(?:apiFetch(?:Json)?(?:<[^(]*>)?\(\s*|agedOptions<T>\()["`](\/api\/[^"`?]*)/g)) {
      called.add(match[1].replace(/\$\{[^}]*\}/g, ":x").replace(/(\w):x$/, "$1"));
    }
  }
  const ownerOnly = ["/api/downloads/gate-results", "/api/downloads/links", "/api/downloads/history", "/api/experiments/exposure"];
  const refusedOnPurpose = ["/api/auth/disconnect", "/api/auth/account", "/api/proxy-download"];
  const answered = fs.readFileSync(path.join(src, "lib/demo/backend.ts"), "utf8") + fs.readFileSync(path.join(src, "lib/demo/growth.ts"), "utf8");
  const routes = [...answered.matchAll(/\["(?:GET|POST|PUT)", "(\/api[^"]+)"/g)].map((match) => match[1].replace(/:\w+/g, ":x"));
  expect(called.size).toBeGreaterThan(40);
  for (const url of called) {
    if (ownerOnly.includes(url) || refusedOnPurpose.includes(url)) continue;
    expect(routes, `${url} has no route in lib/demo`).toContain(url);
  }
});

test("the library is made of the listed songs, each once, with nothing invented", () => {
  const listed = new Set(Object.values(SONG_LISTS).flatMap((list) => list.songs));
  expect(TRACKS).toHaveLength(listed.size);
  expect(new Set(TRACKS.map((track) => track.id)).size).toBe(TRACKS.length);
  for (const name of listed) expect(name, name).toMatch(/^\S.* - .*\S$/);
  for (const playlist of OWN_PLAYLISTS) expect(playlist.trackIds.length, playlist.title).toBeGreaterThan(5);
  expect(OWN_PLAYLISTS[0].trackIds).toHaveLength(10);
});

test("every kind of download is there, and no made-up link can be opened by mistake", () => {
  const statuses = TRACKS.map((track) => downloadStatus(track));
  const counts = countByFilter(statuses);
  for (const kind of ["direct", "gate", "store", "link", "unavailable"] as const) expect(counts[kind], kind).toBeGreaterThan(3);
  for (const status of statuses) {
    if (status.kind === "gate" || status.kind === "link") expect(isDemoOnlyLink(status.href!)).toBe(true);
    if (status.kind === "store") expect(isDemoOnlyLink(status.href!)).toBe(false);
  }
  for (const track of TRACKS) if (track.download_url) expect(isDemoOnlyLink(track.download_url)).toBe(true);
});

test("merging removes repeats, leaves blocked tracks out and keeps what was not copied", async () => {
  const usb = await playlistNamed("Old USB, needs a clean");
  const classics = await playlistNamed("Club Classics");
  const before = (await get("/api/playlists")).total;
  const merged = await post("/api/playlists/merge", { sourcePlaylistIds: [usb.id, classics.id], title: "Merged", deleteAfterMerge: true });
  expect(merged.playlist.title).toBe("Merged");
  expect(merged.playlist).not.toHaveProperty("permalink_url");
  expect(merged.stats.finalCount).toBeLessThan(usb.track_count + classics.track_count);
  expect(merged.deleteErrors[0].error).toMatch(/^Kept: \d+ of its tracks were not copied$/);
  expect((await get("/api/playlists")).total).toBe(before + 1);

  const [a, b] = [await playlistNamed("Beatport Best Sellers 2026"), await playlistNamed("Beatport Tech House Top 10 (2025)")];
  const clean = await post("/api/playlists/merge", { sourcePlaylistIds: [a.id, b.id], title: "Both", deleteAfterMerge: true });
  expect(clean.stats.finalCount).toBe(20);
  expect(clean.deletedPlaylistIds).toEqual([a.id, b.id]);
  expect((await get("/api/dashboard/summary")).playlist_count).toBe(before);
});

test("a playlist can be edited, and shows its blocked tracks only when asked", async () => {
  const usb = await playlistNamed("Old USB, needs a clean");
  const all = await get(`/api/playlists/${usb.id}?access=all`);
  const visible = await get(`/api/playlists/${usb.id}`);
  expect(all.tracks).toHaveLength(usb.track_count);
  expect(visible.tracks.length).toBeLessThan(all.tracks.length);
  const playable = all.tracks.filter((track: Json) => track.access === "playable").map((track: Json) => track.id);
  await send("PUT", `/api/playlists/${usb.id}`, { tracks: playable, remove: [] });
  expect((await playlistNamed("Old USB, needs a clean")).track_count).toBe(playable.length);
});

test("likes can be removed, added and turned into a playlist", async () => {
  const { collection, total } = await get("/api/likes");
  const [first, second] = collection.map((track: Json) => track.id);
  await post("/api/likes/tracks/bulk-unlike", { trackIds: [first, second] });
  expect((await get("/api/likes/paged?limit=200")).total).toBe(total - 2);
  await post("/api/likes/tracks/bulk-like", { trackIds: [first] });
  expect((await get("/api/likes")).collection[0].id).toBe(first);
  const made = await post("/api/playlists/from-likes", { trackIds: [first, second], title: "Two" });
  const more = await post("/api/playlists/from-likes", { trackIds: [second, collection[5].id], targetPlaylistId: made.playlist.id });
  expect(more).toMatchObject({ addedCount: 1, existingTrackCount: 2, totalTracks: 3 });
});

test("moving a track takes it out of the first playlist", async () => {
  const [from, to] = [await playlistNamed("DnB & UKG"), await playlistNamed("Club Classics")];
  const trackId = (await get(`/api/playlists/${from.id}`)).tracks[0].id;
  const body = { action: "move", trackId, sourcePlaylistId: from.id, targetPlaylistId: to.id };
  expect(await post("/api/playlists/transfer-track", body)).toMatchObject({ ok: true, targetTitle: "Club Classics" });
  expect((await playlistNamed("DnB & UKG")).track_count).toBe(from.track_count - 1);
  await expect(post("/api/playlists/transfer-track", body)).rejects.toThrow(/already in/);
});

test("search, compare and audit all find something", async () => {
  const found = await get("/api/playlists/search-tracks?q=remix,%20mau%20p&limit=50&offset=0");
  expect(found.keywords).toEqual(["remix", "mau p"]);
  expect(new Set(found.matches.map((match: Json) => match.matchedIn))).toEqual(new Set(["title", "artist"]));
  const items = [{ playlistId: found.matches[0].playlistId, trackIds: [found.matches[0].trackId] }];
  expect((await post("/api/playlists/tracks/bulk-remove", { items })).removedTotal).toBeGreaterThan(0);

  const [a, b] = [await playlistNamed("Peak Time Tech House"), await playlistNamed("House Party, Front Left")];
  const { summary } = await post("/api/playlists/compare", { playlistAId: a.id, playlistBId: b.id });
  expect(summary.overlapCount).toBeGreaterThan(2);
  expect(summary.uniqueToACount + summary.overlapCount).toBe(summary.playlistA.trackCount);

  const audit = await get("/api/library/audit?limit=20&offset=0");
  expect(audit.summary.duplicates).toBeGreaterThan(0);
  expect(audit.summary.unavailable).toBeGreaterThan(0);
  expect(audit.page.hasMore).toBe(false);

  for (const genre of ["house", "techno", "drum-and-bass", "uk-garage", "afro", "pop", "Tech House"]) {
    expect((await get(`/api/tracks/search?genres=${encodeURIComponent(genre)}&limit=50`)).collection.length, genre).toBeGreaterThan(5);
  }
  const page = await get("/api/tracks/search?genres=electronic&limit=50");
  const offset = new URL(page.next_href).searchParams.get("offset");
  const next = await get(`/api/tracks/search?genres=electronic&limit=50&offset=${offset}`);
  expect(next.collection[0].id).not.toBe(page.collection[0].id);
});

test("some follow back and some do not, and their libraries open", async () => {
  const { collection } = await get("/api/followings/paged?limit=200");
  const back = collection.filter((person: Json) => FOLLOWER_IDS.includes(person.id));
  expect(back.length).toBeGreaterThan(5);
  expect(collection.length - back.length).toBeGreaterThan(5);
  const [person] = collection;
  const likes = await get(`/api/followings/${person.id}/likes/paged?limit=50`);
  const sets = await get(`/api/followings/${person.id}/playlists/paged?limit=50`);
  expect(likes.collection.length).toBeGreaterThan(20);
  const cloned = await post(`/api/followings/${person.id}/playlists/clone`, { playlistIds: sets.collection.map((set: Json) => set.id) });
  expect(cloned.playlists).toHaveLength(2);
  await post("/api/followings/bulk-unfollow", { userIds: [person.id] });
  expect((await get("/api/followings")).total).toBe(collection.length - 1);
  await expect(post("/api/users/likes/clone", { url: person.permalink_url })).rejects.toThrow(/someone you follow/);
});

test("the sample links work, and a real link is turned away with a reason", async () => {
  const batch = await post("/api/resolve/batch?v=2", { urls: [...Object.values(SAMPLE_LINKS), "https://soundcloud.com/someone/a-track"] });
  expect(batch.results.map((row: Json) => row.data?.type ?? row.status)).toEqual(["playlist", "user", "track", "error"]);
  expect((await post("/api/playlists/clone", { url: `${SAMPLE_LINKS.playlist}?si=abc` })).stats).toMatchObject({ verified: true });
  expect((await post("/api/users/likes/clone", { url: SAMPLE_LINKS.profile })).stats.totalTracks).toBeGreaterThan(20);
  await expect(post("/api/resolve?v=2", { url: "https://soundcloud.com/someone/a-track" })).rejects.toThrow(/its own sample links/);
});

test("the sample tracklist matches on its own, apart from the two lines that cannot", async () => {
  const { entries } = parseSetlist(SAMPLE_TRACKLIST);
  expect(entries).toHaveLength(12);
  // The parser reads capitals at the end of a line as a label and drops them.
  expect(entries.map((entry) => entry.label)).toEqual(SAMPLE_TRACKLIST.split("\n").map((line) => line.replace(/^\d+\. /, "")));
  const lines = entries.filter((entry) => entry.kind === "track");
  const { results } = await post("/api/setlists/match", { entries: lines.map((entry) => ({ position: entry.position, query: searchQuery(entry) })) });
  const missed = lines.filter((entry, i) => !rankCandidates(entry, results[i].candidates).pick).map((entry) => entry.label);
  expect(missed).toEqual(["Night Shift FM - Unreleased Dub"]);
});

test("a growth batch follows one account at a time and can be undone", async () => {
  const seeds = (await get("/api/followings")).collection.slice(0, 2).map((person: Json) => person.id);
  const before = (await get("/api/followings")).total;
  const { suggestions } = await post("/api/growth/discover", { inspirationUserIds: seeds, strategy: "both" });
  expect(suggestions.length).toBeGreaterThan(5);
  const targets = suggestions.slice(0, 2).map((s: Json) => ({ userId: s.user.id, likeTrackId: s.suggestedTrack.id }));

  const now = Date.now;
  try {
    const { job } = await post("/api/growth/engage", { targets, likeTracks: true, sessionLabel: "Try", inspirationIds: seeds.join(",") });
    expect(job).toMatchObject({ status: "running", current: 0, total: 2 });
    Date.now = () => now() + 1600;
    expect((await get("/api/growth/engage/status")).job).toMatchObject({ status: "running", followed: 1 });
    Date.now = () => now() + 60_000;
    expect((await get("/api/growth/engage/status")).job).toMatchObject({ status: "complete", followed: 2, liked: 2 });
  } finally {
    Date.now = now;
  }
  expect((await get("/api/followings")).total).toBe(before + 2);
  const { sessions } = await get("/api/growth/history");
  expect(sessions).toHaveLength(2);
  expect(await post("/api/growth/reverse", { filter: { sessionId: sessions[0].sessionId } })).toEqual({ reversed: 4, failed: 0 });
  expect((await get("/api/followings")).total).toBe(before);
  expect((await get("/api/growth/analytics")).perSeed.length).toBeGreaterThan(0);
});

test("a growth batch keeps going after its page is left", async () => {
  const seeds = (await get("/api/followings")).collection.slice(0, 2).map((person: Json) => person.id);
  const before = (await get("/api/followings")).total;
  const { suggestions } = await post("/api/growth/discover", { inspirationUserIds: seeds, strategy: "both" });
  const targets = suggestions.slice(0, 3).map((s: Json) => ({ userId: s.user.id, likeTrackId: null }));
  const now = Date.now;
  try {
    await post("/api/growth/engage", { targets, likeTracks: false, sessionLabel: "Try", inspirationIds: seeds.join(",") });
    Date.now = () => now() + 60_000;
    expect((await get("/api/followings")).total).toBe(before + 3);
  } finally {
    Date.now = now;
  }
});

test("changes last until the demo ends, and then nothing is left", async () => {
  await post("/api/playlists/from-likes", { trackIds: [TRACKS[0].id], title: "Mine" });
  expect((await playlistNamed("Mine")).track_count).toBe(1);
  endDemo();
  expect(isDemo()).toBe(false);
  startDemo();
  expect(await playlistNamed("Mine")).toBeUndefined();
});

test("a page the demo has answered never sends a real request, even after the demo ends", async () => {
  await get("/api/likes");
  endDemo();
  await post("/api/likes/tracks/bulk-unlike", { trackIds: [TRACKS[0].id] });
  // `afterEach` checks that nothing was requested.
});

test("a cancelled request stays cancelled", async () => {
  const controller = new AbortController();
  const pending = demoFetch("/api/likes", { signal: controller.signal });
  controller.abort();
  await expect(pending).rejects.toThrow();
});

test("the demo's address carries the tool to open", () => {
  expect(demoHref()).toBe("/demo/");
  expect(demoHref("/combine")).toBe("/demo/?next=%2Fcombine%2F");
});
