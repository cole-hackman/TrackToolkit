import { jest } from '@jest/globals';
import { readFileSync } from 'fs';

jest.unstable_mockModule('../server/lib/prisma.js', () => ({ default: {} }));
const { DEMO_TOOLS, summarizeDemoUsage } = await import('../server/lib/demo-usage.js');

const stage = (name, people, logged_in = 0, extra = {}) => ({
  stage: name, people, opens: people, connected: 0, logged_in, new_accounts: 0, ...extra,
});
const NONE = { stages: [], tools: [], signedIn: { people: 0 }, accounts: { since: null, total: 0, from_demo: 0 } };

test('the tools are the ones the app lists, without the dashboard', () => {
  const source = readFileSync(new URL('../frontend-UI/src/lib/nav.ts', import.meta.url), 'utf8');
  const nav = source.slice(source.indexOf('export const NAV:'), source.indexOf('export const NAV_LINKS'));
  const slugs = [...nav.matchAll(/href: "\/([^"]+)"/g)].map((match) => match[1]);
  expect(slugs[0]).toBe('dashboard');
  expect(DEMO_TOOLS).toEqual(slugs.slice(1));
});

describe('summarizeDemoUsage', () => {
  test('adds the stages up, and takes every share from everyone who opened the demo', () => {
    const usage = summarizeDemoUsage({
      ...NONE,
      stages: [
        stage('looked', 50, 1, { opens: 60, connected: 2 }),
        stage('opened', 60, 6, { connected: 10, new_accounts: 4 }),
        stage('ran', 90, 18, { opens: 140, connected: 28, new_accounts: 17 }),
      ],
      signedIn: { people: 7 },
    });
    expect(usage).toMatchObject({
      people: 200,
      opens: 260,
      signedIn: 7,
      openedTool: { count: 150, share: 0.75 },
      ranTool: { count: 90, share: 0.45 },
      connected: { count: 40, share: 0.2 },
      loggedIn: { count: 25, share: 0.125 },
      left: { count: 175, share: 0.875 },
      newAccounts: 21,
    });
    expect(usage.stages).toEqual([
      { stage: 'looked', people: 50, loggedIn: 1, share: 0.02 },
      { stage: 'opened', people: 60, loggedIn: 6, share: 0.1 },
      { stage: 'ran', people: 90, loggedIn: 18, share: 0.2 },
    ]);
  });

  test('a stage nobody is in has no rate, and is still listed', () => {
    const { stages, openedTool } = summarizeDemoUsage({ ...NONE, stages: [stage('looked', 4, 1)] });
    expect(openedTool).toEqual({ count: 0, share: 0 });
    expect(stages.map((row) => row.share)).toEqual([0.25, null, null]);
  });

  test('with no visits every share is null, never 0 or NaN', () => {
    const usage = summarizeDemoUsage(NONE);
    expect(usage.since).toBeNull();
    for (const key of ['openedTool', 'ranTool', 'connected', 'loggedIn', 'left']) {
      expect(usage[key]).toEqual({ count: 0, share: null });
    }
    expect(usage.accounts).toEqual({ total: 0, fromDemo: 0, share: null });
  });

  test("a tool's rate is its openers who logged in", () => {
    const { tools } = summarizeDemoUsage({ ...NONE, tools: [{ tool: 'combine', opened: 8, ran: 5, logged_in: 2 }] });
    expect(tools).toEqual([{ tool: 'combine', opened: 8, ran: 5, loggedIn: 2, share: 0.25 }]);
  });

  test('the share of new accounts never passes one when an account was deleted since', () => {
    const since = new Date('2027-01-02T00:00:00Z');
    const of = (total, from_demo) => summarizeDemoUsage({ ...NONE, accounts: { since, total, from_demo } });
    expect(of(84, 21).accounts).toEqual({ total: 84, fromDemo: 21, share: 0.25 });
    expect(of(1, 2).accounts).toEqual({ total: 2, fromDemo: 2, share: 1 });
    expect(of(1, 2).since).toBe('2027-01-02T00:00:00.000Z');
  });
});
