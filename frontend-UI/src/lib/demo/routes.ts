import type { DemoTrack } from "@/lib/demo/library";

/** The small pieces the demo's routes are written with. */

export interface Reply {
  status: number;
  body?: unknown;
}

export interface DemoRequest<S> {
  /** The visitor's library. A route changes it in place. */
  state: S;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
}

/** Method, path (`:name` for a segment) and answer. Null means "no such route". */
export type Route<S> = [method: string, path: string, handle: (request: DemoRequest<S>) => Reply | null];

export const ok = (body: unknown): Reply => ({ status: 200, body });

export const refuse = (status: number, error: string, extra: Record<string, unknown> = {}): Reply => ({
  status,
  body: { ...extra, error },
});

export const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export const idList = (value: unknown): number[] => (Array.isArray(value) ? value.map(num).filter((id) => id > 0) : []);

export const isBlocked = (track: DemoTrack | undefined) => track?.access === "blocked";
