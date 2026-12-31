import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * The demo (`/demo/`) in a browser: the ways in and out, and every tool on
 * the sample library. No API is mocked here. The static server has none, and
 * the demo must not ask for one: any `/api/` request fails the test. What the
 * sample API answers is covered by demo.unit.spec.ts.
 */

const TOOLS = [
  "/dashboard/", "/downloads/", "/export/", "/library-audit/", "/combine/", "/playlist-modifier/", "/playlist-cloner/",
  "/playlist-compare/", "/playlist-health-check/", "/playlist-keyword-search/", "/set-to-playlist/", "/likes-to-playlist/",
  "/playlist-to-likes/", "/like-manager/", "/following-manager/", "/following-library/", "/repost-manager/",
  "/activity-to-playlist/", "/growth/", "/genre-search/", "/link-resolver/",
];

let apiRequests: string[] = [];

test.beforeEach(async ({ page }) => {
  apiRequests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) apiRequests.push(request.url());
  });
});

const bar = (page: Page) => page.getByRole("region", { name: "Demo" });

async function openDemo(page: Page, tool = "/dashboard/") {
  await page.goto(`/demo/?next=${encodeURIComponent(tool)}`);
  await expect(page).toHaveURL(new RegExp(`${tool}$`));
  await expect(bar(page)).toBeVisible();
}

for (const tool of TOOLS) {
  test(`${tool} works on the sample library`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openDemo(page, tool);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(/isn't part of the demo/)).toHaveCount(0);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    const blocking = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
    expect(apiRequests).toEqual([]);
  });
}

test("the home page and the login page open the demo", async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, contentType: "application/json", body: "{}" }));
  await page.goto("/");
  await page.getByRole("main").getByRole("link", { name: "Try the demo" }).first().click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  await expect(bar(page)).toBeVisible();

  await bar(page).getByRole("button", { name: "Exit the demo" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/login/?next=%2Fcombine%2F");
  await page.getByRole("link", { name: "Try the demo" }).click();
  await expect(page).toHaveURL(/\/combine\/$/);
});

test("Connect leaves the demo for the login page, with the tool to come back to", async ({ page }) => {
  await openDemo(page, "/combine/");
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, contentType: "application/json", body: "{}" }));
  await bar(page).getByRole("button", { name: "Connect with SoundCloud" }).click();
  await expect(page).toHaveURL(/\/login\/\?next=%2Fcombine%2F$/);
  await expect(page.getByRole("button", { name: "Continue with SoundCloud" })).toBeVisible();
});

test("a sample download says there is no file, and opens nothing", async ({ page, context }) => {
  await openDemo(page, "/downloads/");
  await page.getByText("Peak Time Tech House").first().click();
  await page.getByRole("button", { name: /\(free download\)$/ }).first().click();
  await expect(bar(page).getByText(/never hands out music/)).toBeVisible();
  await page.getByRole("button", { name: /via Hypeddit|free download gate/ }).first().click();
  await expect(bar(page).getByText(/^Sample link/)).toBeVisible();
  expect(context.pages()).toHaveLength(1);
});

test("the demo starts at a known tool only", async ({ page }) => {
  await page.goto(`/demo/?next=${encodeURIComponent("https://evil.example/")}`);
  await expect(page).toHaveURL(/\/dashboard\/$/);
});
