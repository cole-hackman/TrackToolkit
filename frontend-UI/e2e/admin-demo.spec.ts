import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./fixtures/api";

/** The admin console's Demo tab, against a canned /api/admin/demo/summary answer. */

const USAGE = {
  period: "30d",
  since: "2027-01-02T09:30:00.000Z",
  people: 200,
  opens: 260,
  signedIn: 7,
  openedTool: { count: 150, share: 0.75 },
  ranTool: { count: 90, share: 0.45 },
  connected: { count: 40, share: 0.2 },
  loggedIn: { count: 25, share: 0.125 },
  left: { count: 175, share: 0.875 },
  newAccounts: 21,
  stages: [
    { stage: "looked", people: 50, loggedIn: 1, share: 0.02 },
    { stage: "opened", people: 60, loggedIn: 6, share: 0.1 },
    { stage: "ran", people: 90, loggedIn: 18, share: 0.2 },
  ],
  tools: [
    { tool: "combine", opened: 80, ran: 51, loggedIn: 16, share: 0.2 },
    { tool: "playlist-keyword-search", opened: 12, ran: 0, loggedIn: 0, share: 0 },
  ],
  accounts: { total: 84, fromDemo: 21, share: 0.25 },
  daily: Array.from({ length: 30 }, (_, i) => ({ date: `Jan ${i + 1}`, people: (i * 7) % 11, loggedIn: i % 3 })),
};

const EMPTY = {
  ...USAGE,
  since: null,
  people: 0,
  opens: 0,
  signedIn: 0,
  openedTool: { count: 0, share: null },
  ranTool: { count: 0, share: null },
  connected: { count: 0, share: null },
  loggedIn: { count: 0, share: null },
  left: { count: 0, share: null },
  newAccounts: 0,
  stages: USAGE.stages.map(({ stage }) => ({ stage, people: 0, loggedIn: 0, share: null })),
  tools: [],
  accounts: { total: 0, fromDemo: 0, share: null },
  daily: USAGE.daily.map(({ date }) => ({ date, people: 0, loggedIn: 0 })),
};

async function open(page: Page, body: unknown) {
  await mockApi(page);
  await page.route((url) => url.pathname === "/api/auth/me", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ userId: "u1", soundcloudId: 1000001, username: "cole", displayName: "Cole", avatarUrl: null, isAdmin: true }) }),
  );
  await page.route((url) => url.pathname === "/api/admin/demo/summary", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }),
  );
  await page.goto("/admin/#demo");
  const main = page.getByRole("tabpanel");
  await expect(main.getByText("What these count")).toBeVisible();
  return main;
}

test("the Demo tab shows use, conversion, tools and what each number counts", async ({ page }) => {
  const main = await open(page, USAGE);
  await expect(page.getByRole("tab", { name: /Demo/ })).toHaveAttribute("aria-selected", "true");
  await expect(main.getByText("people · 260 visits")).toBeVisible();
  await expect(main.getByText("12.5% of people")).toBeVisible();
  await expect(main.getByText("87.5% of people, so far")).toBeVisible();
  await expect(main.getByText("18 / 90")).toBeVisible();
  await expect(main.locator("tr", { hasText: "Combine Playlists" })).toContainText("16 (20.0%)");
  await expect(main.getByText(/^21 of 84 accounts created, last 30 days, counting from Jan 2, 2027/)).toBeVisible();
  await expect(main.getByText(/left out \(7 in this window\)/)).toBeVisible();
});

test("before the first visit it says so, and shows no rate", async ({ page }) => {
  const main = await open(page, EMPTY);
  await expect(main.getByText(/No demo visits recorded yet/)).toBeVisible();
  await expect(main.getByText("No tools opened in this window.")).toBeVisible();
  await expect(main.getByText("0.0%")).toHaveCount(0);
});

test("no serious a11y violations and no horizontal overflow", async ({ page }) => {
  await open(page, USAGE);
  await page.waitForTimeout(500); // reveal animations
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
