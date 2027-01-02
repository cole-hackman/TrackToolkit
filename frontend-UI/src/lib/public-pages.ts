/**
 * Every public, indexable page, with the date its content last changed.
 * `app/sitemap.ts` builds `sitemap.xml` from this list at build time, so a
 * tool page or a guide is in the sitemap as soon as it exists.
 *
 * `lastmod` is only worth sending if it is true, and a hand-kept date is easy
 * to forget. So each entry also carries `fingerprint`: a hash of the text of
 * the page's `<main>` as built (`scripts/page-fingerprint.cjs`).
 * `e2e/seo.spec.ts` recomputes it from the export and fails when the text
 * changed but this entry did not. When it fails: set `lastmod` to the day
 * the change ships and paste the new fingerprint the failure prints
 * (`node scripts/page-fingerprint.cjs` lists them all after a build).
 *
 * Only the main content counts. The header, the footer and link targets are
 * shared chrome, and a change there is not a change to the page.
 */

import { GUIDES, guidePath } from "@/lib/guides";
import { TOOL_PAGES } from "@/lib/tool-pages";

export interface PublicPage {
  /** Canonical path, with its trailing slash. */
  path: string;
  /** YYYY-MM-DD. */
  lastmod: string;
  fingerprint: string;
}

/** Keyed by path. A page missing here fails the build (see `PUBLIC_PAGES`). */
const PAGE_DATES: Record<string, { lastmod: string; fingerprint: string }> = {
  "/": { lastmod: "2026-12-31", fingerprint: "b399d274d05c6d55" },
  "/about/": { lastmod: "2026-12-25", fingerprint: "78d1402aa118e774" },
  "/faq/": { lastmod: "2026-12-22", fingerprint: "fd43991861bcc3b6" },
  "/privacy/": { lastmod: "2027-01-01", fingerprint: "4a251988b569cd7d" },
  "/terms/": { lastmod: "2026-09-23", fingerprint: "0950162287a8a89a" },
  "/accessibility/": { lastmod: "2026-12-25", fingerprint: "9e864c47e3c6f6c5" },
  "/tools/": { lastmod: "2026-12-25", fingerprint: "af0d22fae17c0b28" },
  "/tools/combine-playlists/": { lastmod: "2026-12-31", fingerprint: "4354e234e0c63c4d" },
  "/tools/likes-to-playlist/": { lastmod: "2026-12-31", fingerprint: "0786bc934b32d208" },
  "/tools/like-manager/": { lastmod: "2026-12-31", fingerprint: "1fe63fb03e2a6a27" },
  "/tools/following-manager/": { lastmod: "2026-12-31", fingerprint: "02b777d2dd2c3204" },
  "/tools/set-to-playlist/": { lastmod: "2026-12-31", fingerprint: "b552161934e4c5fd" },
  "/tools/playlist-health-check/": { lastmod: "2026-12-31", fingerprint: "39e9c1efbb65cc37" },
  "/tools/playlist-keyword-search/": { lastmod: "2026-12-31", fingerprint: "389d7ab01116a282" },
  "/tools/repost-manager/": { lastmod: "2026-12-31", fingerprint: "85c1be36ddc48582" },
  "/tools/export/": { lastmod: "2026-12-31", fingerprint: "58ae9c9705d302dc" },
  "/tools/playlist-cloner/": { lastmod: "2026-12-31", fingerprint: "36bad75273048a52" },
  "/guides/": { lastmod: "2026-12-25", fingerprint: "5fac24e6551b0fe9" },
  "/guides/soundcloud-500-track-playlist-limit/": { lastmod: "2026-12-25", fingerprint: "7614190ec41bd90b" },
  "/guides/remove-unavailable-tracks-from-soundcloud-playlists/": { lastmod: "2026-12-25", fingerprint: "cb8077df39385f00" },
  "/guides/1001tracklists-to-soundcloud-playlist/": { lastmod: "2026-12-25", fingerprint: "043390bdd41238ae" },
  "/guides/export-soundcloud-likes/": { lastmod: "2026-12-25", fingerprint: "d6d53192208e6a6e" },
};

const PATHS: string[] = [
  "/",
  "/about/",
  "/faq/",
  "/tools/",
  ...TOOL_PAGES.map((page) => page.path),
  "/guides/",
  ...GUIDES.map(guidePath),
  "/privacy/",
  "/terms/",
  "/accessibility/",
];

/** The sitemap, in order. */
export const PUBLIC_PAGES: PublicPage[] = PATHS.map((path) => {
  const dates = PAGE_DATES[path];
  if (!dates) throw new Error(`public-pages.ts: no lastmod for ${path}`);
  return { path, ...dates };
});

for (const path of Object.keys(PAGE_DATES)) {
  if (!PATHS.includes(path)) throw new Error(`public-pages.ts: ${path} is not a public page`);
}
