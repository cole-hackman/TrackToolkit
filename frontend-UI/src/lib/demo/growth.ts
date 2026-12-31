import { FOLLOWER_IDS, PEOPLE, SONG_GENRE_FAMILY, daysAgoIso, likesOf, personById, trackById } from "@/lib/demo/library";
import { type Reply, type Route, idList, num, ok, refuse, str } from "@/lib/demo/routes";

/**
 * Grow Your Network in the demo: a finished campaign to look back on, a scan
 * that suggests invented accounts, and a batch that "follows" them one at a
 * time so its progress can be watched.
 */

interface Action {
  id: string;
  actionType: "follow" | "like";
  targetId: number;
  followedBack: boolean | null;
  checkedAt: string | null;
  reversedAt: string | null;
  sessionId: string;
  createdAt: string;
}

interface Session {
  id: string;
  label: string;
  inspirationIds: number[];
}

interface Job {
  sessionId: string;
  startedAt: number;
  targets: Array<{ userId: number; likeTrackId: number | null }>;
  likeTracks: boolean;
  done: number;
  liked: number;
  status: "running" | "complete" | "cancelled";
}

export interface GrowthState {
  actions: Action[];
  sessions: Session[];
  job: Job | null;
}

/** What a growth route may change: its own rows, and the library it acts on. */
type State = GrowthState & { followings: number[]; likes: number[] };

const DAILY_CAP = 50;
/** The real batch waits much longer between follows; a visitor should not. */
const FOLLOW_EVERY_MS = 1500;
const DAY_MS = 24 * 60 * 60 * 1000;

/** People nobody in the demo follows yet, the pool a scan draws from. */
const strangers = PEOPLE.filter((_, i) => i % 3 === 2);
const PAST_TARGETS = strangers.slice(0, 9);

export function startingGrowth(now: number): GrowthState {
  const inspirationIds = [PEOPLE[0].id, PEOPLE[3].id];
  return {
    sessions: [{ id: "demo-past", label: `Seed: ${PEOPLE[0].username}, ${PEOPLE[3].username}`, inspirationIds }],
    actions: PAST_TARGETS.map((person, i) => ({
      id: `demo-past-${i}`,
      actionType: "follow",
      targetId: person.id,
      followedBack: i < 7 ? FOLLOWER_IDS.includes(person.id) : null,
      checkedAt: i < 7 ? daysAgoIso(4 + (i % 3), now) : null,
      reversedAt: null,
      sessionId: "demo-past",
      createdAt: daysAgoIso(11, now),
    })),
    job: null,
  };
}

const follows = (state: GrowthState) => state.actions.filter((action) => action.actionType === "follow");

function limits(state: GrowthState) {
  const used24h = follows(state).filter((action) => Date.now() - Date.parse(action.createdAt) < DAY_MS).length;
  // No cooldown between batches here, so the tool can be tried twice.
  return { dailyCap: DAILY_CAP, used24h, remaining: Math.max(0, DAILY_CAP - used24h), cooldownRemainingMs: 0 };
}

/** Records the follows whose turn has come since the batch started. */
function advance(state: State): Job | null {
  const { job } = state;
  if (job?.status !== "running") return job;
  const due = Math.min(job.targets.length, Math.floor((Date.now() - job.startedAt) / FOLLOW_EVERY_MS));
  for (; job.done < due; job.done++) {
    const { userId, likeTrackId } = job.targets[job.done];
    const row = {
      followedBack: null,
      checkedAt: null,
      reversedAt: null,
      sessionId: job.sessionId,
      createdAt: new Date().toISOString(),
    };
    state.actions.unshift({ ...row, id: `${job.sessionId}-f${job.done}`, actionType: "follow", targetId: userId });
    if (!state.followings.includes(userId)) state.followings.unshift(userId);
    if (job.likeTracks && likeTrackId) {
      state.actions.unshift({ ...row, id: `${job.sessionId}-l${job.done}`, actionType: "like", targetId: likeTrackId });
      if (!state.likes.includes(likeTrackId)) state.likes.unshift(likeTrackId);
      job.liked++;
    }
  }
  if (job.done === job.targets.length) job.status = "complete";
  return job;
}

function jobReply(state: State) {
  const job = advance(state);
  if (!job) return null;
  return {
    sessionId: job.sessionId,
    sessionLabel: state.sessions.find((session) => session.id === job.sessionId)?.label ?? "",
    status: job.status,
    current: job.done,
    total: job.targets.length,
    followed: job.done,
    liked: job.liked,
    errorCount: 0,
    likeTracks: job.likeTracks,
  };
}

function actionReply(state: GrowthState, action: Action) {
  const person = action.actionType === "follow" ? personById(action.targetId) : undefined;
  const track = action.actionType === "like" ? trackById(action.targetId) : undefined;
  return {
    ...action,
    targetName: person?.username ?? track?.title ?? null,
    targetAvatar: person?.avatar_url ?? track?.artwork_url ?? null,
    targetFollowers: person?.followers_count ?? null,
    targetFollowings: person?.followings_count ?? null,
    reversed: action.reversedAt !== null,
    sessionLabel: state.sessions.find((session) => session.id === action.sessionId)?.label ?? null,
  };
}

function sessionReply(state: GrowthState, session: Session) {
  const actions = state.actions.filter((action) => action.sessionId === session.id);
  const live = actions.filter((action) => action.reversedAt === null && action.actionType === "follow");
  return {
    sessionId: session.id,
    label: session.label,
    date: actions[0]?.createdAt ?? new Date().toISOString(),
    totalActions: actions.length,
    followedBack: live.filter((action) => action.followedBack === true).length,
    notFollowedBack: live.filter((action) => action.followedBack === false).length,
    unchecked: live.filter((action) => action.followedBack === null).length,
    reversed: actions.filter((action) => action.reversedAt !== null).length,
  };
}

function discover(state: State, seeds: number[], genre: string): Reply {
  const seen = new Set([...follows(state).map((action) => action.targetId), ...state.followings]);
  const pool = strangers.filter((person) => !seen.has(person.id));
  const focused = genre && genre !== "any" ? pool.filter((person) => SONG_GENRE_FAMILY[person.genre] === genre) : pool;
  const seedGenres = new Set(seeds.map((id) => personById(id)?.genre));
  const suggestions = focused
    .map((person) => {
      const ratio = person.followings_count / person.followers_count;
      const near = seedGenres.has(person.genre);
      const score = Math.max(22, Math.min(97, Math.round((near ? 58 : 30) + Math.min(ratio, 1.6) * 22 + (person.id % 6))));
      const track = trackById(likesOf(person)[0]);
      return {
        user: person,
        score,
        scoreLabel: score >= 70 ? "high" : score >= 40 ? "medium" : "low",
        signals: {
          followBackRatio: Math.round(ratio * 100) / 100,
          sharedInspirationCount: 1 + (person.id % Math.max(1, seeds.length)),
          isRelatedArtist: near,
          isCreator: person.track_count > 0,
          genreAffinity: near ? 0.9 : 0.4,
        },
        genres: [person.genre],
        suggestedTrack: track
          ? {
              id: track.id,
              title: track.title,
              artwork_url: track.artwork_url,
              likes_count: track.likes_count,
              playback_count: track.playback_count,
              permalink_url: track.permalink_url,
            }
          : null,
      };
    })
    .sort((a, b) => b.score - a.score);
  return ok({
    suggestions,
    stats: {
      inspirationUsers: seeds.length,
      candidatesScanned: PEOPLE.length,
      afterDedup: pool.length,
      suggestionsReturned: suggestions.length,
      seedGenres: [...seedGenres],
      genreFocus: genre && genre !== "any" ? genre : null,
      genreChecked: pool.length,
      genreMatched: focused.length,
      genreUnknown: 0,
      genreSkipped: 0,
      durationMs: 1900,
    },
  });
}

export const growthRoutes: Route<State>[] = [
  ["GET", "/api/growth/limits", ({ state }) => {
    advance(state);
    return ok(limits(state));
  }],
  ["GET", "/api/growth/stats", ({ state }) => {
    const all = follows(state);
    const checked = all.filter((action) => action.followedBack !== null);
    return ok({
      totalFollowed: all.length,
      totalLiked: state.actions.length - all.length,
      followedBackRate: checked.length ? checked.filter((action) => action.followedBack).length / checked.length : 0,
      activeFollows: all.filter((action) => action.reversedAt === null).length,
      reversedFollows: all.filter((action) => action.reversedAt !== null).length,
      uncheckedFollows: all.length - checked.length,
    });
  }],
  ["GET", "/api/growth/history", ({ state }) => {
    advance(state);
    return ok({
      actions: state.actions.map((action) => actionReply(state, action)),
      sessions: state.sessions.map((session) => sessionReply(state, session)),
    });
  }],
  ["GET", "/api/growth/analytics", ({ state }) => {
    const seeds = new Map<number, { follows: number; followedBack: number; checked: number }>();
    const curve = ["0-3 days", "4-7 days", "8-14 days", "15+ days"].map((bucket) => ({ bucket, followedBack: 0, notFollowedBack: 0 }));
    for (const action of follows(state)) {
      for (const id of state.sessions.find((session) => session.id === action.sessionId)?.inspirationIds ?? []) {
        const row = seeds.get(id) ?? { follows: 0, followedBack: 0, checked: 0 };
        row.follows++;
        if (action.followedBack !== null) row.checked++;
        if (action.followedBack) row.followedBack++;
        seeds.set(id, row);
      }
      if (action.followedBack === null || !action.checkedAt) continue;
      const days = (Date.parse(action.checkedAt) - Date.parse(action.createdAt)) / DAY_MS;
      const bucket = curve[days <= 3 ? 0 : days <= 7 ? 1 : days <= 14 ? 2 : 3];
      if (action.followedBack) bucket.followedBack++;
      else bucket.notFollowedBack++;
    }
    return ok({
      perSeed: [...seeds].map(([id, row]) => ({
        seedId: String(id),
        name: personById(id)?.username ?? "",
        ...row,
        rate: row.checked ? row.followedBack / row.checked : null,
      })),
      followBackCurve: curve,
      totalFollows: follows(state).length,
    });
  }],
  ["POST", "/api/growth/discover", ({ state, body }) => discover(state, idList(body.inspirationUserIds), str(body.genre))],
  ["POST", "/api/growth/engage", ({ state, body }) => {
    if (advance(state)?.status === "running") return refuse(409, "An engagement batch is already running.");
    const targets = (Array.isArray(body.targets) ? (body.targets as Array<Record<string, unknown>>) : []).map((target) => ({
      userId: num(target.userId),
      likeTrackId: num(target.likeTrackId) || null,
    }));
    const budget = limits(state);
    if (targets.length > budget.remaining) {
      return refuse(400, `Only ${budget.remaining} follows remaining in your daily budget. Select ${budget.remaining} or fewer users.`, { budget });
    }
    const sessionId = `demo-${Date.now()}`;
    state.sessions.unshift({
      id: sessionId,
      label: str(body.sessionLabel) || "Demo session",
      inspirationIds: str(body.inspirationIds).split(",").map(Number).filter(Boolean),
    });
    state.job = { sessionId, startedAt: Date.now(), targets, likeTracks: body.likeTracks === true, done: 0, liked: 0, status: "running" };
    return ok({ job: jobReply(state), budget });
  }],
  ["GET", "/api/growth/engage/status", ({ state }) => ok({ job: jobReply(state) })],
  ["POST", "/api/growth/engage/cancel", ({ state }) => {
    const job = advance(state);
    const cancelled = job?.status === "running";
    if (job && cancelled) job.status = "cancelled";
    return ok({ cancelled });
  }],
  ["POST", "/api/growth/check-followbacks", ({ state, body }) => {
    const sessionId = str(body.sessionId);
    let checked = 0;
    let followedBack = 0;
    let alreadyChecked = 0;
    for (const action of follows(state)) {
      if (action.reversedAt !== null || (sessionId && action.sessionId !== sessionId)) continue;
      if (action.checkedAt && Date.now() - Date.parse(action.checkedAt) < DAY_MS) {
        alreadyChecked++;
        continue;
      }
      action.followedBack = FOLLOWER_IDS.includes(action.targetId);
      action.checkedAt = new Date().toISOString();
      checked++;
      if (action.followedBack) followedBack++;
    }
    return ok({ checked, followedBack, didNotFollowBack: checked - followedBack, alreadyChecked });
  }],
  ["POST", "/api/growth/reverse", ({ state, body }) => {
    const ids = Array.isArray(body.actionIds) ? new Set(body.actionIds.map(String)) : null;
    const filter = (body.filter ?? {}) as { sessionId?: string; followedBack?: boolean; actionType?: string };
    const targets = state.actions.filter(
      (action) =>
        action.reversedAt === null &&
        (ids
          ? ids.has(action.id)
          : (!filter.sessionId || action.sessionId === filter.sessionId) &&
            (!filter.actionType || action.actionType === filter.actionType) &&
            (filter.followedBack === undefined || action.followedBack === filter.followedBack)),
    );
    for (const action of targets) {
      action.reversedAt = new Date().toISOString();
      if (action.actionType === "follow") state.followings = state.followings.filter((id) => id !== action.targetId);
      else state.likes = state.likes.filter((id) => id !== action.targetId);
    }
    return ok({ reversed: targets.length, failed: 0 });
  }],
];
