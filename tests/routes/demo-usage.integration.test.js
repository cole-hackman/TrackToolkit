/**
 * The demo counts against a real Postgres: the upsert that takes events in any
 * order, the login match on `lastLoginAt`, and the summary's SQL.
 *
 * Skipped unless TT_TEST_DATABASE_URL points at a THROWAWAY database whose
 * schema is in sync. It deletes every row in demo_visitors and users.
 * tests/setup-env.js stops the run unless the URL is on localhost and the
 * database name contains "test".
 */
const url = process.env.TT_TEST_DATABASE_URL;
const maybe = url ? describe : describe.skip;
if (url) process.env.DATABASE_URL = url;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HOUR = 3_600_000;

maybe('demo usage against a real database', () => {
  let prisma;
  let usage;

  beforeAll(async () => {
    ({ default: prisma } = await import('../../server/lib/prisma.js'));
    usage = await import('../../server/lib/demo-usage.js');
  });
  beforeEach(async () => {
    await prisma.demoVisitor.deleteMany();
    await prisma.user.deleteMany();
  });
  afterAll(() => prisma?.$disconnect());

  const record = (visitor, event, tool, signedIn = false) => usage.recordDemoEvent({ visitor, event, tool, signedIn });
  const account = (n, { createdAt, lastLoginAt }) =>
    prisma.user.create({ data: { id: `u-${n}`, soundcloudId: n, username: `user${n}`, createdAt, lastLoginAt } });
  const summary = async (since = new Date(0)) => usage.summarizeDemoUsage(await usage.readDemoUsage(since));

  test('events at the same moment, in any order, make one row', async () => {
    await Promise.all([
      record(id(1), 'tool-open', 'combine'), record(id(1), 'open'), record(id(1), 'tool-run', 'combine'),
      record(id(1), 'tool-run', 'combine'), record(id(1), 'tool-open', 'growth'), record(id(1), 'connect'),
    ]);
    await record(id(1), 'open');
    const [row, ...rest] = await prisma.demoVisitor.findMany();
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ opens: 2, toolsRun: ['combine'], signedIn: false, loggedInAt: null });
    expect([...row.toolsOpened].sort()).toEqual(['combine', 'growth']);
    expect(row.connectAt).toBeInstanceOf(Date);
  });

  test('only a login after the demo counts, and only once', async () => {
    const before = new Date(Date.now() - HOUR);
    const after = new Date(Date.now() + HOUR);
    await account(1, { createdAt: after, lastLoginAt: after });
    await account(2, { createdAt: before, lastLoginAt: after });
    await account(3, { createdAt: before, lastLoginAt: before });
    await account(4, { createdAt: before, lastLoginAt: after });
    for (const n of [1, 2, 3]) await record(id(n), 'open');
    await record(id(4), 'open', undefined, true);
    for (const n of [1, 2, 3, 4]) await usage.markDemoLogin(id(n), `u-${n}`);
    await usage.markDemoLogin(id(1), 'u-2');

    const rows = await prisma.demoVisitor.findMany({ orderBy: { id: 'asc' } });
    expect(rows.map((row) => row.loggedInAt)).toEqual([after, after, null, null]);
    expect(rows.map((row) => row.newAccount)).toEqual([true, false, false, false]);
    expect(await summary()).toMatchObject({
      people: 3, signedIn: 1, newAccounts: 1, loggedIn: { count: 2 }, left: { count: 1 }, accounts: { total: 1, fromDemo: 1 },
    });
  });

  test('the summary groups people by how far they got, and a window by first opening', async () => {
    await record(id(1), 'open');
    await record(id(2), 'open');
    await record(id(2), 'tool-open', 'growth');
    await record(id(3), 'open');
    await record(id(3), 'tool-run', 'combine');
    await record(id(3), 'tool-open', 'growth');
    await account(3, { lastLoginAt: new Date(Date.now() + HOUR) });
    await usage.markDemoLogin(id(3), 'u-3');
    await prisma.demoVisitor.update({ where: { id: id(1) }, data: { firstOpenedAt: new Date('2026-01-01T00:00:00Z') } });

    const all = await summary();
    expect(all.stages.map((row) => [row.stage, row.people, row.loggedIn])).toEqual([['looked', 1, 0], ['opened', 1, 0], ['ran', 1, 1]]);
    expect(all.tools).toEqual([
      { tool: 'growth', opened: 2, ran: 0, loggedIn: 1, share: 0.5 },
      { tool: 'combine', opened: 1, ran: 1, loggedIn: 1, share: 1 },
    ]);
    expect((await summary(new Date(Date.now() - HOUR))).people).toBe(2);
  });
});
