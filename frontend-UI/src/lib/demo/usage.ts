import { demoVisitor, ensureDemoVisitor, forgetDemoVisitor, isDemo } from "@/lib/demo/mode";
import { toolSlugForPath } from "@/lib/nav";

/**
 * Counts how the demo is used, for the admin console's Demo tab.
 *
 * The only requests the demo makes. Each carries the browser's random demo id
 * and which step happened: the demo was started, a tool was opened or run,
 * Connect was pressed. Nothing a visitor types or picks is in them. After a
 * login the id is sent once more and then forgotten, which is how a login
 * that follows the demo is told from one that does not. What the server keeps
 * is in `server/lib/demo-usage.js`.
 *
 * Every call is fire-and-forget: a count that fails must not touch the page.
 */

type DemoStep = "open" | "connect";
type DemoToolStep = "tool-open" | "tool-run";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

/** Tool steps this page load has sent. The server keeps each one once anyway. */
const sent = new Set<string>();

function post(path: string, body: Record<string, string>): Promise<Response> {
  // Not `apiFetch`, which the demo answers itself. `keepalive` lets "connect"
  // finish while the page is being left.
  return fetch(`${API_BASE}/api/demo/${path}`, {
    method: "POST",
    credentials: "include",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function send(event: DemoStep | DemoToolStep, tool?: string): void {
  const visitor = isDemo() ? ensureDemoVisitor() : null;
  if (!visitor) return;
  void post("activity", { visitor, event, ...(tool ? { tool } : {}) }).catch(() => undefined);
}

export function recordDemo(step: DemoStep): void {
  send(step);
}

/** The tool on screen, or null on a page that is not one. */
export function demoTool(): string | null {
  return typeof window === "undefined" ? null : toolSlugForPath(window.location?.pathname ?? "");
}

/** Records that the tool on screen was opened or run. */
export function recordDemoTool(step: DemoToolStep): void {
  const tool = demoTool();
  if (!tool || sent.has(`${step} ${tool}`)) return;
  sent.add(`${step} ${tool}`);
  send(step, tool);
}

/** Called once a real session is known. Keeps the id to try again if it fails. */
export async function reportDemoLogin(): Promise<void> {
  const visitor = demoVisitor();
  if (!visitor) return;
  const response = await post("login", { visitor });
  if (response.ok) forgetDemoVisitor();
}
