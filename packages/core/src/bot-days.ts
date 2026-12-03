import { HANDOFF_TURNS_PER_DAY } from "./bots.ts";
import { localParts } from "./local-time.ts";
import type { SqlPort } from "./ports.ts";

/**
 * #91 (spec 6.5, decided in #79 point 5 and #81 points 1, 2 and 6): a bot's day. The budget of handoff turns is counted
 * in `bot_days` (migration 22) by the local date in the phone's zone, so a new day starts at local midnight. Counters are
 * numbers on the phone and go nowhere.
 */

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** The local date of an instant in `timeZone`, as `bot_days.day` stores it: "2026-11-11". */
export function localDay(at: number, timeZone: string): string {
  const p = localParts(at, timeZone);
  return `${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)}`;
}

export interface BotDays {
  /** The handoff turns `botId` took today. */
  handoffTurns(botId: string): Promise<number>;
  /** Counts one handoff turn for `botId` today; returns today's count with it. */
  countHandoff(botId: string): Promise<number>;
  /**
   * Takes one of today's handoff turns for `botId`, checked and counted in one transaction so two deliveries at once
   * can't both take the last one. False when the budget is spent; `lift` (the user's Run) takes one past it.
   */
  takeHandoff(botId: string, opts?: { lift?: boolean }): Promise<boolean>;
  /** True once `botId` took HANDOFF_TURNS_PER_DAY handoff turns today. */
  outOfBudget(botId: string): Promise<boolean>;
  /**
   * #99: one step of a bots' wake for `botId` today: the wake, a routine turn when it ran a routine (never a handoff
   * turn: those are counted by `takeHandoff`), and its model time, on battery or while charging (#81 point 9).
   */
  countWake(botId: string, step: { routine: boolean; modelMs: number; charging: boolean }): Promise<void>;
  /** #99, spec 7: today's background model time on battery, across every bot. */
  batteryModelMs(): Promise<number>;
}

export function createBotDays(sql: SqlPort, opts: { now: () => number; timeZone: () => string }): BotDays {
  const today = () => localDay(opts.now(), opts.timeZone());
  const api: BotDays = {
    async handoffTurns(botId) {
      const [row] = await sql.query<{ n: number }>("SELECT handoff_turns AS n FROM bot_days WHERE bot_id = ? AND day = ?", [botId, today()]);
      return Number(row?.n ?? 0);
    },
    async countHandoff(botId) {
      const day = today();
      return sql.transaction(async (tx) => {
        await tx.exec(
          "INSERT INTO bot_days (bot_id, day, handoff_turns) VALUES (?, ?, 1) ON CONFLICT(bot_id, day) DO UPDATE SET handoff_turns = handoff_turns + 1",
          [botId, day],
        );
        const [row] = await tx.query<{ n: number }>("SELECT handoff_turns AS n FROM bot_days WHERE bot_id = ? AND day = ?", [botId, day]);
        return Number(row?.n ?? 0);
      });
    },
    async takeHandoff(botId, opts = {}) {
      const day = today();
      return sql.transaction(async (tx) => {
        const [row] = await tx.query<{ n: number }>("SELECT handoff_turns AS n FROM bot_days WHERE bot_id = ? AND day = ?", [botId, day]);
        if (!opts.lift && Number(row?.n ?? 0) >= HANDOFF_TURNS_PER_DAY) return false;
        await tx.exec(
          "INSERT INTO bot_days (bot_id, day, handoff_turns) VALUES (?, ?, 1) ON CONFLICT(bot_id, day) DO UPDATE SET handoff_turns = handoff_turns + 1",
          [botId, day],
        );
        return true;
      });
    },
    async outOfBudget(botId) {
      return (await api.handoffTurns(botId)) >= HANDOFF_TURNS_PER_DAY;
    },
    async countWake(botId, step) {
      const ms = Number.isFinite(step.modelMs) ? Math.max(0, Math.round(step.modelMs)) : 0;
      const routine = step.routine ? 1 : 0;
      const battery = step.charging ? 0 : ms;
      const charging = step.charging ? ms : 0;
      await sql.exec(
        `INSERT INTO bot_days (bot_id, day, routine_turns, model_ms_battery, model_ms_charging, wakes) VALUES (?, ?, ?, ?, ?, 1)
         ON CONFLICT(bot_id, day) DO UPDATE SET routine_turns = routine_turns + excluded.routine_turns,
           model_ms_battery = model_ms_battery + excluded.model_ms_battery, model_ms_charging = model_ms_charging + excluded.model_ms_charging,
           wakes = wakes + 1`,
        [botId, today(), routine, battery, charging],
      );
    },
    async batteryModelMs() {
      const [row] = await sql.query<{ n: number | null }>("SELECT SUM(model_ms_battery) AS n FROM bot_days WHERE day = ?", [today()]);
      return Number(row?.n ?? 0);
    },
  };
  return api;
}

/** #81 point 6: replies that say nothing, per language, as `quietKey` leaves them. */
const QUIET_WORDS: ReadonlySet<string> = new Set(
  [
    // es-419
    "ok", "vale", "listo", "gracias", "entendido", "de acuerdo", "nada",
    // en
    "okay", "thanks", "got it", "noted", "done", "nothing",
  ].map((w) => quietKey(w)),
);

/** Only letters and digits, lowercased, without accents: punctuation, emoji and whitespace dropped. */
function quietKey(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]/gu, "").toLocaleLowerCase();
}

/**
 * Silence over noise (spec 6.5, #81 point 6): true when a bot's reply to a handoff says nothing, so code closes the task
 * with no message and no card. Code trims the reply and drops punctuation, emoji and whitespace; what is left is empty,
 * under 4 letters or digits, or a word on the short list per language.
 */
export function quietReply(text: string): boolean {
  const key = quietKey(text);
  return [...key].length < 4 || QUIET_WORDS.has(key);
}
