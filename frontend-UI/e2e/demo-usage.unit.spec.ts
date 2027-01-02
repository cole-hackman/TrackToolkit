import { expect, test } from "@playwright/test";
import { demoFetch } from "../src/lib/demo/backend";
import { demoVisitor, endDemo, startDemo } from "../src/lib/demo/mode";
import { recordDemo, recordDemoTool, reportDemoLogin } from "../src/lib/demo/usage";
import { NAV_LINKS, toolSlugForPath } from "../src/lib/nav";

/**
 * What the demo reports about itself (`src/lib/demo/usage.ts`), and that it
 * reports nothing else. A tool step is sent once per page load, so each test
 * uses a tool of its own.
 */

class MemoryStorage {
  private items = new Map<string, string>();
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, value);
  removeItem = (key: string) => void this.items.delete(key);
}

let requests: Array<{ url: string; body: Record<string, string> }> = [];
let status = 204;
const realFetch = globalThis.fetch;

const openPage = (pathname: string) => Object.assign(window, { location: { pathname } });
const steps = () => requests.map(({ body }) => [body.event, body.tool].filter(Boolean).join(" "));

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "viewport-independent unit tests");
  requests = [];
  status = 204;
  Object.assign(globalThis, {
    window: { sessionStorage: new MemoryStorage(), localStorage: new MemoryStorage(), location: { pathname: "/dashboard/" } },
    fetch: async (url: unknown, init: RequestInit) => {
      requests.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return new Response(null, { status });
    },
  });
  startDemo();
});

test.afterEach(() => {
  globalThis.fetch = realFetch;
  Reflect.deleteProperty(globalThis, "window");
});

test("every step carries the same random id and nothing but the step", () => {
  recordDemo("open");
  openPage("/combine/");
  recordDemoTool("tool-open");
  recordDemoTool("tool-run");
  recordDemoTool("tool-run");
  recordDemo("connect");
  expect(steps()).toEqual(["open", "tool-open combine", "tool-run combine", "connect"]);
  expect(requests.every(({ url }) => url === "/api/demo/activity")).toBe(true);
  expect(new Set(requests.map(({ body }) => body.visitor))).toEqual(new Set([demoVisitor()]));
  for (const { body } of requests) expect(Object.keys(body).sort()).toEqual(body.tool ? ["event", "tool", "visitor"] : ["event", "visitor"]);
});

test("the dashboard and the account page are not tools, and an export page is Export", () => {
  for (const path of ["/", "/dashboard/", "/account/", "/feedback/", "/sort-likes/"]) expect(toolSlugForPath(path), path).toBeNull();
  expect(toolSlugForPath("/export/likes/")).toBe("export");
  for (const { href } of NAV_LINKS) if (href !== "/dashboard") expect(toolSlugForPath(`${href}/`)).toBe(href.slice(1));
});

test("running a tool counts, loading its page does not", async () => {
  const send = (url: string, method = "GET", body?: unknown) => demoFetch(url, { method, body: body ? JSON.stringify(body) : undefined });
  openPage("/like-manager/");
  const likes = await (await send("/api/likes")).json();
  await send("/api/events", "POST", { feature: "like-manager" });
  expect(steps()).toEqual([]);
  await send("/api/likes/tracks/bulk-unlike", "POST", { trackIds: [likes.collection[0].id] });
  expect(steps()).toEqual(["tool-run like-manager"]);

  const [playlist] = (await (await send("/api/playlists")).json()).collection;
  openPage("/playlist-modifier/");
  await send(`/api/playlists/${playlist.id}`);
  openPage("/playlist-cloner/");
  await send("/api/playlists/clone", "POST", { url: "https://soundcloud.com/not/a-sample" });
  expect(steps()).toHaveLength(1);

  openPage("/playlist-health-check/");
  await send(`/api/playlists/${playlist.id}?access=all`);
  openPage("/library-audit/");
  await send("/api/library/audit?limit=20&offset=0");
  expect(steps().slice(1)).toEqual(["tool-run playlist-health-check", "tool-run library-audit"]);
});

test("outside the demo nothing is sent and no id is made", () => {
  endDemo();
  openPage("/genre-search/");
  recordDemo("open");
  recordDemoTool("tool-open");
  expect(requests).toEqual([]);
  expect(demoVisitor()).toBeNull();
});

test("a login is reported with the id, which is dropped only once the server has it", async () => {
  recordDemo("open");
  const visitor = demoVisitor();
  endDemo();
  requests = [];
  status = 500;
  await reportDemoLogin();
  expect(demoVisitor()).toBe(visitor);
  status = 204;
  await reportDemoLogin();
  expect(requests).toEqual([{ url: "/api/demo/login", body: { visitor } }, { url: "/api/demo/login", body: { visitor } }]);
  expect(demoVisitor()).toBeNull();
  await reportDemoLogin();
  expect(requests).toHaveLength(2);
});

test("a browser that blocks storage is not counted, and nothing breaks", () => {
  Object.defineProperty(window, "localStorage", { get: () => { throw new Error("blocked"); } });
  recordDemo("open");
  expect(requests).toEqual([]);
});
