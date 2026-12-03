import type { BotDays, Routine, RoutinesStore, SqlPort } from "@hermit/core";
import { botsWakePlan, createNightLock, type BotsWakePause, type BotsWakeStep, type DeviceState } from "@hermit/night";
import type { AloneTurnInput, AloneTurnResult } from "./alone-turns.ts";
import { runEnd } from "./bots.ts";
import type { Handoffs } from "./handoffs.ts";

/**
 * #99 (spec 6.7 and 7, Q202): one pass of `hermit-bots-wake`. One pass at a time with the night shift: it takes the
 * night's run lock (the same row), so a wake never runs beside a night pass, the in-app timer or another wake. Then the
 * plan from @hermit/night decides on the device's readings and what waits, and at most one small step runs: a handoff
 * that waits, or the routine that waited longest, as one alone turn (3 model calls, about 90 s). Its run and model time
 * are recorded per bot in `bot_days`, and the lock is released.
 */

/**
 * A wake's step is one alone turn of about 90 s: the lock expires well before the night's 45 minutes, so a pass the
 * system killed holds neither the night shift nor the next wake for long.
 */
export const BOTS_WAKE_LOCK_TTL_MS = 10 * 60_000;
/** When the latest wake step started (epoch ms), in `settings`. */
export const BOTS_WAKE_LAST_KEY = "bots.wake.last";

export type BotsWakeOutcome =
  | { ran: true; charging: boolean; step: BotsWakeStep }
  | { ran: false; reason: BotsWakePause | "busy" | "aborted" };

export interface BotsWakeDeps {
  sql: SqlPort;
  days: BotDays;
  routines: RoutinesStore;
  handoffs: Pick<Handoffs, "ready" | "step">;
  runAlone(botId: string, input: AloneTurnInput): Promise<AloneTurnResult>;
  now(): number;
  newId(): string;
  /** #100 (spec 6.7): the idle rule and its check-ins, run by code on every pass, whatever the plan says; runs no bot. */
  idle?(): Promise<void>;
}

export interface BotsWake {
  run(opts: { conditions(): DeviceState | Promise<DeviceState>; aborted?(): boolean }): Promise<BotsWakeOutcome>;
  /** Whether the native job is needed: an active routine, or a handoff that waits (its budget comes back at midnight). */
  wanted(): Promise<boolean>;
}

export function createBotsWake(deps: BotsWakeDeps): BotsWake {
  const lock = createNightLock(deps.sql, BOTS_WAKE_LOCK_TTL_MS);

  const lastStepAt = async (): Promise<number | undefined> => {
    const [row] = await deps.sql.query<{ value: string }>("SELECT value FROM settings WHERE key = ?", [BOTS_WAKE_LAST_KEY]);
    const at = Number(row?.value);
    return row && Number.isFinite(at) ? at : undefined;
  };

  const active = async (): Promise<Array<{ id: string; nextRunAt: number }>> =>
    deps.sql.query<{ id: string; nextRunAt: number }>(
      "SELECT id, next_run_at AS nextRunAt FROM routines WHERE active = 1 AND next_run_at IS NOT NULL ORDER BY next_run_at, created_at, rowid",
    );

  /** One routine's scheduled run, as a Test runs it (#83 point 6) but moving the schedule on. */
  const runRoutine = async (routine: Routine): Promise<number> => {
    const run = await deps.routines.startRun({ id: deps.newId(), routineId: routine.id, test: false });
    const started = deps.now();
    let end: ReturnType<typeof runEnd>;
    try {
      end = runEnd(await deps.runAlone(routine.botId, {
        kind: "routine",
        routineId: routine.id,
        instruction: routine.instruction,
        trusted: routine.trust !== "untrusted",
        ...(routine.taintKind ? { taintKind: routine.taintKind } : {}),
      }));
    } catch {
      end = { state: "failed", reason: "error", changed: false };
    }
    // The turn's own time until model time is metered per call (#81 point 9): an upper bound, so the cap errs on the safe side.
    const modelMs = deps.now() - started;
    await deps.routines.finishRun(run.id, { ...end, modelMs });
    return modelMs;
  };

  return {
    async run(opts) {
      if (opts.aborted?.()) return { ran: false, reason: "aborted" };
      const owner = `bots-${deps.newId()}`;
      if (!(await lock.acquire(owner, deps.now()))) return { ran: false, reason: "busy" };
      try {
        // A check-in or a pause never waits on the battery: it is bookkeeping, not a bot's turn. It never fails the pass.
        await deps.idle?.().catch(() => {});
        if (opts.aborted?.()) return { ran: false, reason: "aborted" };
        const now = deps.now();
        const [device, last, batteryModelMsToday, handoffs, routines] = await Promise.all([
          opts.conditions(), lastStepAt(), deps.days.batteryModelMs(), deps.handoffs.ready(), active(),
        ]);
        const plan = botsWakePlan(device, { ...(last !== undefined ? { lastStepAt: last } : {}), batteryModelMsToday, handoffs, routines }, now);
        if (!plan.run) return { ran: false, reason: plan.reason };
        if (opts.aborted?.()) return { ran: false, reason: "aborted" };
        // Stamped before the step, so a step the system kills still counts toward how often wakes run.
        await deps.sql.exec("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [BOTS_WAKE_LAST_KEY, String(now)]);
        const { step } = plan;
        if (step.kind === "handoff") {
          const started = deps.now();
          const delivered = await deps.handoffs.step(step.taskId);
          if (delivered?.turn) await deps.days.countWake(delivered.receiverBotId, { routine: false, modelMs: deps.now() - started, charging: plan.charging });
        } else {
          const routine = await deps.routines.get(step.routineId);
          if (routine) await deps.days.countWake(routine.botId, { routine: true, modelMs: await runRoutine(routine), charging: plan.charging });
        }
        return { ran: true, charging: plan.charging, step };
      } finally {
        // Once an erase began, the lock row goes with the tables; nothing more is written.
        if (!opts.aborted?.()) await lock.release(owner);
      }
    },

    async wanted() {
      const [row] = await deps.sql.query<{ n: number }>(
        `SELECT (SELECT COUNT(*) FROM routines WHERE active = 1) + (SELECT COUNT(*) FROM a2a_tasks WHERE state = 'TASK_STATE_SUBMITTED') AS n`,
      );
      return Number(row?.n ?? 0) > 0;
    },
  };
}
