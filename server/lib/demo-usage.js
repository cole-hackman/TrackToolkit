/**
 * Who tries the demo (`/demo/`), how far they get, and how many log in.
 *
 * The demo runs in the browser and its tools never reach this server, so the
 * page reports a few facts about its own use (frontend lib/demo/usage.ts):
 * the demo was started, a tool was opened or run, Connect was pressed. They
 * land in one row per browser, under a random id. Not operation-log actions:
 * those need a user, and a demo run must never count as a real one.
 *
 * LOGINS. After someone signs in, the same browser sends its id once more,
 * now with a session. `markDemoLogin` compares that account's `lastLoginAt`
 * with the demo's first opening, so only a login that came after the demo
 * counts. The row keeps when, and whether the account was new, but not which
 * account.
 *
 * WHAT THE NUMBERS CANNOT SEE. A "person" is a browser: someone who tries the
 * demo on a phone and logs in on a laptop is one person who left. So is
 * someone whose browser cleared its storage in between (Safari does after
 * seven days without a visit). The reports come from a page with no account,
 * so anyone can send false ones; they are for reading trends.
 */
import prisma from './prisma.js';

/** `NAV` in frontend-UI/src/lib/nav.ts without the dashboard (tests/demo-usage.test.js). */
export const DEMO_TOOLS = Object.freeze([
  'downloads',
  'export',
  'library-audit',
  'combine',
  'playlist-modifier',
  'playlist-cloner',
  'playlist-compare',
  'playlist-health-check',
  'playlist-keyword-search',
  'set-to-playlist',
  'likes-to-playlist',
  'playlist-to-likes',
  'like-manager',
  'following-manager',
  'following-library',
  'repost-manager',
  'activity-to-playlist',
  'growth',
  'genre-search',
  'link-resolver',
]);

export const DEMO_TOOL_EVENTS = Object.freeze(['tool-open', 'tool-run']);
export const DEMO_EVENTS = Object.freeze(['open', ...DEMO_TOOL_EVENTS, 'connect']);

/**
 * Adds one event to a visitor's row. One statement, because a page sends
 * "open" and "tool-open" together and they can arrive in either order.
 */
export async function recordDemoEvent({ visitor, event, tool, signedIn }) {
  const now = new Date();
  const opened = tool ? [tool] : [];
  const run = event === 'tool-run' ? [tool] : [];
  await prisma.$executeRaw`
    INSERT INTO demo_visitors AS v
      (id, "firstOpenedAt", opens, "signedIn", "toolsOpened", "toolsRun", "connectAt")
    VALUES (
      ${visitor}, ${now}, ${event === 'open' ? 1 : 0}, ${signedIn},
      ${opened}::text[], ${run}::text[], ${event === 'connect' ? now : null}
    )
    ON CONFLICT (id) DO UPDATE SET
      opens = v.opens + EXCLUDED.opens,
      "toolsOpened" = CASE WHEN v."toolsOpened" @> EXCLUDED."toolsOpened"
        THEN v."toolsOpened" ELSE v."toolsOpened" || EXCLUDED."toolsOpened" END,
      "toolsRun" = CASE WHEN v."toolsRun" @> EXCLUDED."toolsRun"
        THEN v."toolsRun" ELSE v."toolsRun" || EXCLUDED."toolsRun" END,
      "connectAt" = COALESCE(v."connectAt", EXCLUDED."connectAt")
  `;
}

/** Stamps the visitor's row if this account logged in after opening the demo. */
export async function markDemoLogin(visitor, userId) {
  await prisma.$executeRaw`
    UPDATE demo_visitors v
    SET "loggedInAt" = u."lastLoginAt",
        "newAccount" = u."createdAt" >= v."firstOpenedAt"
    FROM users u
    WHERE v.id = ${visitor}
      AND u.id = ${userId}
      AND v."loggedInAt" IS NULL
      AND NOT v."signedIn"
      AND u."lastLoginAt" >= v."firstOpenedAt"
  `;
}

/** An admin trying the demo is not a visitor. */
export async function forgetDemoVisitor(visitor) {
  await prisma.demoVisitor.deleteMany({ where: { id: visitor } });
}

/** The rows behind the admin Demo tab, for people who first opened it since `cutoff`. */
export async function readDemoUsage(cutoff) {
  const [stages, tools, days, [signedIn], [accounts]] = await Promise.all([
    prisma.$queryRaw`
      SELECT CASE WHEN cardinality("toolsRun") > 0 THEN 'ran'
                  WHEN cardinality("toolsOpened") > 0 THEN 'opened'
                  ELSE 'looked' END AS stage,
             COUNT(*)::int AS people,
             SUM(opens)::int AS opens,
             COUNT("connectAt")::int AS connected,
             COUNT("loggedInAt")::int AS logged_in,
             COUNT(*) FILTER (WHERE "newAccount")::int AS new_accounts
      FROM demo_visitors
      WHERE "firstOpenedAt" >= ${cutoff} AND NOT "signedIn"
      GROUP BY 1
    `,
    prisma.$queryRaw`
      SELECT tool,
             COUNT(*)::int AS opened,
             COUNT(*) FILTER (WHERE tool = ANY("toolsRun"))::int AS ran,
             COUNT("loggedInAt")::int AS logged_in
      FROM demo_visitors, unnest("toolsOpened") AS tool
      WHERE "firstOpenedAt" >= ${cutoff} AND NOT "signedIn"
      GROUP BY tool
      ORDER BY opened DESC, tool
    `,
    prisma.$queryRaw`
      SELECT DATE_TRUNC('day', "firstOpenedAt") AS day,
             COUNT(*)::int AS people,
             COUNT("loggedInAt")::int AS logged_in
      FROM demo_visitors
      WHERE "firstOpenedAt" >= ${cutoff} AND NOT "signedIn"
      GROUP BY 1
      ORDER BY 1
    `,
    prisma.$queryRaw`
      SELECT COUNT(*)::int AS people
      FROM demo_visitors
      WHERE "firstOpenedAt" >= ${cutoff} AND "signedIn"
    `,
    // New accounts are counted from the first demo row on: an account older
    // than the tracking could not have been seen in the demo.
    prisma.$queryRaw`
      SELECT s.since,
             (SELECT COUNT(*) FROM users
               WHERE "createdAt" >= ${cutoff} AND "createdAt" >= s.since)::int AS total,
             (SELECT COUNT(*) FROM demo_visitors
               WHERE "newAccount" AND "loggedInAt" >= ${cutoff})::int AS from_demo
      FROM (SELECT MIN("firstOpenedAt") AS since FROM demo_visitors) s
    `,
  ]);
  return { stages, tools, days, signedIn, accounts };
}

const STAGES = ['looked', 'opened', 'ran'];

/** `part / whole`, or null when there is no whole to take a share of. */
const share = (part, whole) => (whole > 0 ? part / whole : null);

/** The counts and shares the Demo tab shows. Pure: `readDemoUsage` has the SQL. */
export function summarizeDemoUsage({ stages, tools, signedIn, accounts }) {
  const byStage = new Map(stages.map((row) => [row.stage, row]));
  const sum = (field) => stages.reduce((total, row) => total + (row[field] ?? 0), 0);
  const people = sum('people');
  const loggedIn = sum('logged_in');
  const fromDemo = accounts?.from_demo ?? 0;
  // An account deleted since still counts as one the demo brought in.
  const allAccounts = Math.max(accounts?.total ?? 0, fromDemo);
  const ranTool = byStage.get('ran')?.people ?? 0;
  const step = (count) => ({ count, share: share(count, people) });

  return {
    since: accounts?.since ? new Date(accounts.since).toISOString() : null,
    people,
    opens: sum('opens'),
    signedIn: signedIn?.people ?? 0,
    openedTool: step(ranTool + (byStage.get('opened')?.people ?? 0)),
    ranTool: step(ranTool),
    connected: step(sum('connected')),
    loggedIn: step(loggedIn),
    left: step(people - loggedIn),
    newAccounts: sum('new_accounts'),
    stages: STAGES.map((stage) => {
      const row = byStage.get(stage);
      return {
        stage,
        people: row?.people ?? 0,
        loggedIn: row?.logged_in ?? 0,
        share: share(row?.logged_in ?? 0, row?.people ?? 0),
      };
    }),
    tools: tools.map((row) => ({
      tool: row.tool,
      opened: row.opened,
      ran: row.ran,
      loggedIn: row.logged_in,
      share: share(row.logged_in, row.opened),
    })),
    accounts: { total: allAccounts, fromDemo, share: share(fromDemo, allAccounts) },
  };
}
