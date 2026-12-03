import type { SqlPort } from "./ports.ts";
import { nextRun, parseRoutine, type RoutineParseFailureCode, type RoutineRule } from "./routine-parse.ts";
import type { TaintSource } from "./types.ts";

/**
 * Routines (#97, spec 6.2, 6.7 and 7; migration 19): one bot's instruction plus when to run it. Code parses the words
 * into a rule and decides when it runs; the model never picks a schedule. Each routine keeps its latest 20 runs.
 */

export const MAX_ROUTINES_PER_BOT = 50;
export const ROUTINE_RUNS_KEPT = 20;
const DAY_MS = 24 * 60 * 60_000;
/** A bot the user hasn't opened in 7 days gets its routines checked in on (spec 6.7). */
export const IDLE_CHECK_IN_MS = 7 * DAY_MS;
/** With no answer 3 days after the check-in, they pause (spec 6.7). */
export const IDLE_PAUSE_MS = 3 * DAY_MS;

/**
 * Where a routine's words came from (spec 7): typed by the user, or a draft the user confirmed, count as the user's
 * words; words drafted after outside text are untrusted and unlock nothing.
 */
export type RoutineTrust = "typed" | "confirmed" | "untrusted";
export type RoutineRunState = "running" | "done" | "failed";
export type RoutinePausedReason = "idle";

export interface Routine {
  id: string;
  botId: string;
  /** The words as the user wrote them, said back on screen. */
  words: string;
  /** What the bot is told to do when it runs. */
  instruction: string;
  trust: RoutineTrust;
  /** What tainted an untrusted routine's words. */
  taintKind?: TaintSource["kind"];
  rule: RoutineRule;
  active: boolean;
  /** Paused by code (the idle rule), not turned off by the user. */
  pausedReason?: RoutinePausedReason;
  /** When the idle check-in was marked; cleared by an answer or the pause. */
  checkInAt?: number;
  /** When the latest scheduled run started. */
  lastRunAt?: number;
  /** UTC ms. Shown as "around", never as exact (Q202). */
  nextRunAt?: number;
  createdAt: number;
}

export interface RoutineRun {
  id: string;
  routineId: string;
  botId: string;
  state: RoutineRunState;
  /** A code, never the model's words (#83). */
  reason?: string;
  /** Whether the run found or did anything ("nothing new" otherwise). */
  changed: boolean;
  modelMs: number;
  /** Started from Test, not by the schedule (#83 point 6). */
  test: boolean;
  startedAt: number;
  endedAt?: number;
}

export type RoutineErrorCode = "not_found" | "too_many_routines" | "cant_parse" | "bad_trust";

export class RoutineError extends Error {
  readonly code: RoutineErrorCode;
  /** The parser's code when the words have no schedule it can read. */
  readonly parse?: RoutineParseFailureCode;

  constructor(code: RoutineErrorCode, message: string, parse?: RoutineParseFailureCode) {
    super(message);
    this.name = "RoutineError";
    this.code = code;
    if (parse !== undefined) this.parse = parse;
  }
}

export interface NewRoutine {
  id: string;
  botId: string;
  words: string;
  trust: RoutineTrust;
  taintKind?: TaintSource["kind"];
}

export interface RoutinesStore {
  list(botId: string): Promise<Routine[]>;
  get(id: string): Promise<Routine | undefined>;
  add(input: NewRoutine): Promise<Routine>;
  update(id: string, patch: { words: string; trust: RoutineTrust; taintKind?: TaintSource["kind"] }): Promise<Routine>;
  setActive(id: string, active: boolean): Promise<Routine>;
  remove(id: string): Promise<void>;
  /** Active routines whose next run has come, the one that waited longest first (spec 7). */
  due(now: number): Promise<Routine[]>;
  startRun(input: { id: string; routineId: string; test: boolean }): Promise<RoutineRun>;
  finishRun(runId: string, end: { state: "done" | "failed"; reason?: string; changed: boolean; modelMs: number }): Promise<RoutineRun>;
  /** Newest first, at most 20. */
  runs(routineId: string): Promise<RoutineRun[]>;
  /**
   * The idle rule (spec 6.7): routines of a bot not opened in 7 days are marked for a check-in; 3 days after it with no
   * answer (the bot opened again), they pause. Returns the bots newly checked in on and newly paused.
   */
  idle(now: number, openedAt: (botId: string) => number): Promise<{ checkIn: string[]; paused: string[] }>;
}

interface RoutineRow {
  id: string; bot_id: string; instruction: string; trust: RoutineTrust; taint_kind: string | null; rule: string; words: string;
  active: number; paused_reason: RoutinePausedReason | null; check_in_at: number | null; last_run_at: number | null;
  next_run_at: number | null; created_at: number;
}

interface RunRow {
  id: string; routine_id: string; bot_id: string; state: RoutineRunState; reason: string | null; changed: number;
  model_ms: number; test: number; started_at: number; ended_at: number | null;
}

const toRoutine = (r: RoutineRow): Routine => ({
  id: r.id,
  botId: r.bot_id,
  words: r.words,
  instruction: r.instruction,
  trust: r.trust,
  ...(r.taint_kind !== null ? { taintKind: r.taint_kind as TaintSource["kind"] } : {}),
  rule: JSON.parse(r.rule) as RoutineRule,
  active: r.active === 1,
  ...(r.paused_reason !== null ? { pausedReason: r.paused_reason } : {}),
  ...(r.check_in_at !== null ? { checkInAt: r.check_in_at } : {}),
  ...(r.last_run_at !== null ? { lastRunAt: r.last_run_at } : {}),
  ...(r.next_run_at !== null ? { nextRunAt: r.next_run_at } : {}),
  createdAt: r.created_at,
});

const toRun = (r: RunRow): RoutineRun => ({
  id: r.id,
  routineId: r.routine_id,
  botId: r.bot_id,
  state: r.state,
  ...(r.reason !== null ? { reason: r.reason } : {}),
  changed: r.changed === 1,
  modelMs: r.model_ms,
  test: r.test === 1,
  startedAt: r.started_at,
  ...(r.ended_at !== null ? { endedAt: r.ended_at } : {}),
});

/** Spaces folded and ends trimmed: the words are kept as the user wrote them, otherwise. */
const cleanWords = (words: string) => words.trim().replace(/\s+/g, " ");

function checkTrust(trust: RoutineTrust, taintKind: TaintSource["kind"] | undefined): void {
  if (trust === "untrusted" && taintKind === undefined) throw new RoutineError("bad_trust", "An untrusted routine names what tainted it.");
  if (trust !== "untrusted" && taintKind !== undefined) throw new RoutineError("bad_trust", "Only an untrusted routine has a taint.");
}

export function createRoutinesStore(sql: SqlPort, opts: { now: () => number; timeZone: () => string }): RoutinesStore {
  const { now } = opts;
  /** Stored on the battery floor, the slower one: the next run is said as "around" (Q202). */
  const next = (rule: RoutineRule, after: number) => nextRun(rule, after, { timeZone: opts.timeZone(), charging: false });

  function parse(words: string): RoutineRule {
    const parsed = parseRoutine(words, { now: now(), timeZone: opts.timeZone() });
    if (!parsed.ok) throw new RoutineError("cant_parse", "No schedule in those words.", parsed.code);
    return parsed.rule;
  }

  async function find(q: SqlPort, id: string): Promise<Routine | undefined> {
    const [row] = await q.query<RoutineRow>("SELECT * FROM routines WHERE id = ?", [id]);
    return row ? toRoutine(row) : undefined;
  }

  async function require(q: SqlPort, id: string): Promise<Routine> {
    const routine = await find(q, id);
    if (!routine) throw new RoutineError("not_found", "That routine doesn't exist.");
    return routine;
  }

  async function requireRun(q: SqlPort, id: string): Promise<RoutineRun> {
    const [row] = await q.query<RunRow>("SELECT * FROM routine_runs WHERE id = ?", [id]);
    if (!row) throw new RoutineError("not_found", "That run doesn't exist.");
    return toRun(row);
  }

  return {
    async list(botId) {
      return (await sql.query<RoutineRow>("SELECT * FROM routines WHERE bot_id = ? ORDER BY created_at, rowid", [botId])).map(toRoutine);
    },

    get: (id) => find(sql, id),

    async add(input) {
      checkTrust(input.trust, input.taintKind);
      const words = cleanWords(input.words);
      const rule = parse(words);
      return sql.transaction(async (tx) => {
        const [bot] = await tx.query<{ id: string }>("SELECT id FROM bots WHERE id = ?", [input.botId]);
        if (!bot) throw new RoutineError("not_found", "That bot doesn't exist.");
        const [row] = await tx.query<{ n: number }>("SELECT COUNT(*) AS n FROM routines WHERE bot_id = ?", [input.botId]);
        if (Number(row?.n ?? 0) >= MAX_ROUTINES_PER_BOT) {
          throw new RoutineError("too_many_routines", `A bot has at most ${MAX_ROUTINES_PER_BOT} routines.`);
        }
        const at = now();
        await tx.exec(
          "INSERT INTO routines (id, bot_id, instruction, trust, taint_kind, rule, words, active, next_run_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
          [input.id, input.botId, words, input.trust, input.taintKind ?? null, JSON.stringify(rule), words, next(rule, at), at],
        );
        return require(tx, input.id);
      });
    },

    async update(id, patch) {
      checkTrust(patch.trust, patch.taintKind);
      const words = cleanWords(patch.words);
      const rule = parse(words);
      return sql.transaction(async (tx) => {
        const before = await require(tx, id);
        await tx.exec(
          "UPDATE routines SET words = ?, instruction = ?, trust = ?, taint_kind = ?, rule = ?, next_run_at = ? WHERE id = ?",
          [words, words, patch.trust, patch.taintKind ?? null, JSON.stringify(rule), before.active ? next(rule, now()) : null, id],
        );
        return require(tx, id);
      });
    },

    async setActive(id, active) {
      return sql.transaction(async (tx) => {
        const before = await require(tx, id);
        // On again counts from now, so the time it was off never fires at once; off has no next run.
        await tx.exec(
          "UPDATE routines SET active = ?, paused_reason = NULL, check_in_at = NULL, next_run_at = ? WHERE id = ?",
          [active ? 1 : 0, active ? next(before.rule, now()) : null, id],
        );
        return require(tx, id);
      });
    },

    async remove(id) {
      await sql.transaction(async (tx) => {
        await require(tx, id);
        await tx.exec("DELETE FROM routine_runs WHERE routine_id = ?", [id]);
        await tx.exec("DELETE FROM routines WHERE id = ?", [id]);
      });
    },

    async due(at) {
      return (
        await sql.query<RoutineRow>(
          "SELECT * FROM routines WHERE active = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at, created_at, rowid",
          [at],
        )
      ).map(toRoutine);
    },

    async startRun(input) {
      return sql.transaction(async (tx) => {
        const routine = await require(tx, input.routineId);
        await tx.exec(
          "INSERT INTO routine_runs (id, routine_id, bot_id, state, test, started_at) VALUES (?, ?, ?, 'running', ?, ?)",
          [input.id, routine.id, routine.botId, input.test ? 1 : 0, now()],
        );
        // The latest 20 stay, pruned with each insert (#79).
        await tx.exec(
          `DELETE FROM routine_runs WHERE routine_id = ? AND id NOT IN (
             SELECT id FROM routine_runs WHERE routine_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?)`,
          [routine.id, routine.id, ROUTINE_RUNS_KEPT],
        );
        return requireRun(tx, input.id);
      });
    },

    async finishRun(runId, end) {
      return sql.transaction(async (tx) => {
        const run = await requireRun(tx, runId);
        const at = now();
        await tx.exec(
          "UPDATE routine_runs SET state = ?, reason = ?, changed = ?, model_ms = ?, ended_at = ? WHERE id = ?",
          [end.state, end.reason ?? null, end.changed ? 1 : 0, Math.max(0, Math.round(end.modelMs)), at, runId],
        );
        // A scheduled run moves the schedule on; a test leaves it where it was (#83 point 6).
        const routine = await find(tx, run.routineId);
        if (routine && !run.test) {
          await tx.exec("UPDATE routines SET last_run_at = ?, next_run_at = ? WHERE id = ?", [
            run.startedAt, routine.active ? next(routine.rule, at) : null, routine.id,
          ]);
        }
        return requireRun(tx, runId);
      });
    },

    async runs(routineId) {
      return (
        await sql.query<RunRow>("SELECT * FROM routine_runs WHERE routine_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?", [routineId, ROUTINE_RUNS_KEPT])
      ).map(toRun);
    },

    async idle(at, openedAt) {
      return sql.transaction(async (tx) => {
        const rows = (await tx.query<RoutineRow>("SELECT * FROM routines WHERE active = 1 ORDER BY bot_id, created_at, rowid")).map(toRoutine);
        const checkIn = new Set<string>();
        const paused = new Set<string>();
        for (const r of rows) {
          const opened = openedAt(r.botId);
          if (r.checkInAt !== undefined) {
            if (opened >= r.checkInAt) {
              // Opening the bot answers the check-in: its routines keep running.
              await tx.exec("UPDATE routines SET check_in_at = NULL WHERE id = ?", [r.id]);
            } else if (at - r.checkInAt >= IDLE_PAUSE_MS) {
              await tx.exec("UPDATE routines SET active = 0, paused_reason = 'idle', check_in_at = NULL, next_run_at = NULL WHERE id = ?", [r.id]);
              paused.add(r.botId);
            }
          } else if (at - opened >= IDLE_CHECK_IN_MS) {
            await tx.exec("UPDATE routines SET check_in_at = ? WHERE id = ?", [at, r.id]);
            checkIn.add(r.botId);
          }
        }
        return { checkIn: [...checkIn], paused: [...paused] };
      });
    },
  };
}
