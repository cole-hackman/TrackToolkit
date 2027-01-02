/**
 * Whether this tab is showing the demo (`/demo/`), and the way in and out.
 *
 * In the demo every page of the app runs as it does for a signed-in user, but
 * `apiFetch` answers from `lib/demo/backend.ts` and sends nothing: no
 * SoundCloud account, session or database is involved. The flag and the
 * visitor's changes live in sessionStorage, so they last as long as the tab
 * and never touch what a real account keeps in localStorage. The one thing
 * kept longer is a random id, for counting who logs in after the demo
 * (`lib/demo/usage.ts`).
 */

const FLAG_KEY = "track-toolkit-demo";
export const DEMO_STATE_KEY = "track-toolkit-demo-state";
const COUNTED_KEY = "track-toolkit-demo-counted";
const VISITOR_KEY = "track-toolkit-demo-visitor";

export function isDemo(): boolean {
  try {
    return typeof window !== "undefined" && window.sessionStorage.getItem(FLAG_KEY) === "1";
  } catch {
    return false;
  }
}

/** Turns the demo on. False when the browser blocks sessionStorage. */
export function startDemo(): boolean {
  try {
    window.sessionStorage.setItem(FLAG_KEY, "1");
    return isDemo();
  } catch {
    return false;
  }
}

export function endDemo(): void {
  try {
    for (const key of [FLAG_KEY, DEMO_STATE_KEY, COUNTED_KEY]) window.sessionStorage.removeItem(key);
  } catch {
    // Storage blocked: the demo could not have started.
  }
}

/** True once per visit to the demo, so its start is counted once. */
export function claimDemoStart(): boolean {
  try {
    if (window.sessionStorage.getItem(COUNTED_KEY)) return false;
    window.sessionStorage.setItem(COUNTED_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

/** This browser's id in the demo counts, or null if it has none. */
export function demoVisitor(): string | null {
  try {
    return window.localStorage.getItem(VISITOR_KEY);
  } catch {
    return null;
  }
}

/** The same id, made on first use. Null when the browser can't make or keep one. */
export function ensureDemoVisitor(): string | null {
  try {
    const id = demoVisitor() ?? crypto.randomUUID();
    window.localStorage.setItem(VISITOR_KEY, id);
    return id;
  } catch {
    return null;
  }
}

export function forgetDemoVisitor(): void {
  try {
    window.localStorage.removeItem(VISITOR_KEY);
  } catch {
    // Nothing was stored.
  }
}

/** Leaves the demo with a full page load, so no demo data stays in memory. */
export function leaveDemo(to: string): void {
  endDemo();
  window.location.assign(to);
}

/** Forgets the visitor's changes and reloads the page they are on. */
export function resetDemo(): void {
  try {
    window.sessionStorage.removeItem(DEMO_STATE_KEY);
  } catch {
    // Nothing was stored.
  }
  window.location.reload();
}

/** The demo's address, opening `tool` (a `NAV` href) when given. */
export function demoHref(tool?: string): string {
  return tool ? `/demo/?next=${encodeURIComponent(`${tool}/`)}` : "/demo/";
}

/* ── Links that lead nowhere real ── */

/** Every made-up account, playlist and gate in the demo has this in its link. */
export const DEMO_SLUG = "tt-demo";
export const DEMO_USERNAME = "demo-library";

export function isDemoOnlyLink(url: string): boolean {
  return url.includes(DEMO_SLUG);
}

export const DEMO_NOTICE_EVENT = "track-toolkit-demo-notice";

/** Shows a message in the demo bar (`components/DemoBar.tsx`). */
export function demoNotice(message: string): void {
  window.dispatchEvent(new CustomEvent<string>(DEMO_NOTICE_EVENT, { detail: message }));
}

/**
 * For code about to open `url`: true, with a notice, when it is one of the
 * demo's made-up links and must not be opened.
 */
export function stopDemoLink(url: string): boolean {
  if (!isDemo() || !isDemoOnlyLink(url)) return false;
  demoNotice(
    url.includes("soundcloud.com")
      ? "This account is made up for the demo. With your own library, this opens SoundCloud."
      : "Sample link. With your own library, this opens the page the artist linked.",
  );
  return true;
}
