"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { toolLabelForPath } from "@/lib/nav";
import { TrendChart } from "../charts";
import { fmtInt, periodLong } from "../format";
import { BarList, Empty, ErrorNotice, Mini, Panel, RowSkeleton, Segmented, Stat, TableShell, tdClass, thClass } from "../primitives";
import { useDemoUsage } from "../queries";
import type { DemoStage, Period } from "../types";

/**
 * Who tries the demo, how far they get, and how many log in afterwards.
 * Every number says on the page what it counts; the limits of the counting
 * are in server/lib/demo-usage.js.
 */

const numClass = cn(tdClass, "whitespace-nowrap text-right font-mono tabular-nums");
const numHead = cn(thClass, "text-right");

const METRICS = [
  { value: "people", label: "Opened" },
  { value: "loggedIn", label: "Logged in" },
] as const;

const STAGE_LABEL: Record<DemoStage, string> = {
  looked: "Dashboard only",
  opened: "Opened a tool only",
  ran: "Ran a tool",
};

/** 0.125 → "12.5%". One decimal: these rates are small. */
function fmtShare(value: number | null | undefined): string {
  return value == null ? "—" : `${(value * 100).toFixed(1)}%`;
}

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

interface Props {
  period: Period;
  enabled: boolean;
}

export function DemoView({ period, enabled }: Props) {
  const demoQ = useDemoUsage(period, enabled);
  const [metric, setMetric] = React.useState<(typeof METRICS)[number]["value"]>("people");
  const demo = demoQ.data;
  const loading = demoQ.isPending;

  if (demoQ.isError && !demo) {
    return <ErrorNotice message="Could not load demo usage." onRetry={() => demoQ.refetch()} />;
  }

  const steps = demo
    ? [
        { key: "opened", label: "Opened the demo", count: demo.people, share: demo.people ? 1 : null },
        { key: "tool", label: "Opened a tool", ...demo.openedTool },
        { key: "ran", label: "Ran a tool", ...demo.ranTool },
        { key: "connect", label: "Pressed Connect", ...demo.connected },
        { key: "login", label: "Logged in", ...demo.loggedIn },
      ]
    : [];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat
          index={0}
          label="Opened the demo"
          value={fmtInt(demo?.people)}
          sub={demo ? `people · ${fmtInt(demo.opens)} visits` : undefined}
          loading={loading}
        />
        <Stat
          index={1}
          label="Ran a tool"
          value={fmtInt(demo?.ranTool.count)}
          sub={demo ? `${fmtShare(demo.ranTool.share)} of people` : undefined}
          tone="info"
          loading={loading}
        />
        <Stat
          index={2}
          label="Logged in after"
          value={fmtInt(demo?.loggedIn.count)}
          sub={demo ? `${fmtShare(demo.loggedIn.share)} of people` : undefined}
          tone="ok"
          loading={loading}
        />
        <Stat
          index={3}
          label="New accounts"
          value={fmtInt(demo?.newAccounts)}
          sub="of those logins, first time here"
          tone="ok"
          loading={loading}
        />
        <Stat
          index={4}
          label="Left, no login"
          value={fmtInt(demo?.left.count)}
          sub={demo ? `${fmtShare(demo.left.share)} of people, so far` : undefined}
          tone="muted"
          loading={loading}
          className="col-span-2 lg:col-span-1"
        />
      </div>

      {demo && demo.since === null && (
        <Empty>No demo visits recorded yet. Counting starts with the first person who opens the demo after this release.</Empty>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel
          index={5}
          title="Per day"
          hint="By the day someone first opened the demo. A later login counts on that same day."
          action={<Segmented size="sm" label="Demo metric" options={METRICS} value={metric} onChange={setMetric} />}
        >
          {loading ? (
            <RowSkeleton rows={1} height="h-[200px]" />
          ) : (
            <TrendChart
              data={demo?.daily ?? []}
              metric={metric}
              label={metric === "people" ? "People" : "Logins"}
              tone={metric === "people" ? "info" : "ok"}
              height={200}
            />
          )}
        </Panel>

        <Panel index={6} title="How far they get" hint="People who did each step at least once, as a share of everyone who opened the demo.">
          {loading ? (
            <RowSkeleton rows={5} height="h-5" />
          ) : (
            <BarList
              tone="info"
              items={steps.map((step) => ({
                key: step.key,
                label: step.label,
                value: step.count,
                sub: fmtShare(step.share),
                tone: step.key === "login" ? "ok" : undefined,
              }))}
            />
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel
          index={7}
          title="Tools"
          hint="People per tool. Ran means they used its button, not only looked. Logged in is the share of its openers who logged in, whatever else they tried."
        >
          {loading ? (
            <RowSkeleton rows={6} />
          ) : !demo || demo.tools.length === 0 ? (
            <Empty>No tools opened in this window.</Empty>
          ) : (
            <TableShell minWidth={440} label="Demo tools">
              <thead>
                <tr>
                  <th scope="col" className={thClass}>Tool</th>
                  <th scope="col" className={numHead}>Opened</th>
                  <th scope="col" className={numHead}>Ran</th>
                  <th scope="col" className={numHead}>Logged in</th>
                </tr>
              </thead>
              <tbody>
                {demo.tools.map((row) => (
                  <tr key={row.tool}>
                    <td className={tdClass}>{toolLabelForPath(`/${row.tool}`) ?? row.tool}</td>
                    <td className={numClass}>{fmtInt(row.opened)}</td>
                    <td className={numClass}>{fmtInt(row.ran)}</td>
                    <td className={numClass}>
                      {fmtInt(row.loggedIn)} <span className="text-muted-foreground">({fmtShare(row.share)})</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </Panel>

        <Panel index={8} title="Does it bring logins?" hint="The share who logged in, by how far they got.">
          {loading || !demo ? (
            <RowSkeleton rows={3} height="h-5" />
          ) : (
            <>
              <BarList
                tone="ok"
                max={100}
                items={demo.stages.map((row) => ({
                  key: row.stage,
                  label: STAGE_LABEL[row.stage],
                  value: (row.share ?? 0) * 100,
                  display: fmtShare(row.share),
                  sub: `${fmtInt(row.loggedIn)} / ${fmtInt(row.people)}`,
                }))}
              />
              <div className="mt-5 border-t border-border/60 pt-4">
                <Mini label="of new accounts tried the demo first" value={fmtShare(demo.accounts.share)} tone="ok" />
                <p className="mt-2 text-[12px] leading-snug text-muted-foreground">
                  {fmtInt(demo.accounts.fromDemo)} of {fmtInt(demo.accounts.total)} accounts created, {periodLong(period)}
                  {demo.since ? `, counting from ${fmtDay(demo.since)}` : ""}.
                </p>
              </div>
            </>
          )}
        </Panel>
      </div>

      <Panel index={9} title="What these count">
        <ul className="list-disc space-y-1.5 pl-5 text-[12px] leading-snug text-muted-foreground">
          <li>A person is one browser. Someone who tries the demo on a phone and logs in on a laptop shows as left.</li>
          <li>The time window picks people by when they first opened the demo. Recent ones may still log in.</li>
          <li>Clearing browser data breaks the link to a later login. Safari does that after 7 days away.</li>
          <li>
            People already signed in when they opened the demo are left out{demo ? ` (${fmtInt(demo.signedIn)} in this window)` : ""}, and so are
            admins once they log in.
          </li>
          <li>Visitors who never open the demo are not counted anywhere, so there is no login rate for them to compare with.</li>
        </ul>
      </Panel>
    </div>
  );
}
