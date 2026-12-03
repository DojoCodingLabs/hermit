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
  /**
   * #101 (#81 point 9): one turn's model time for `botId` today, by kind: the user's turn in the chat (`chat`), or an
   * alone turn a handoff or a routine started. Only the model's calls, timed on this phone.
   */
  countModelTime(botId: string, kind: ModelTimeKind, ms: number): Promise<void>;
  /** #101: each bot's model time today and over the last 7 local days, for every bot with any in that week. */
  usage(): Promise<BotUsage[]>;
}

/** #101: what started a bot's turn. The user's turns are chat time; handoffs and routines are background time. */
export type ModelTimeKind = "chat" | "handoff" | "routine";

/** #101: a bot's model time over some days, in ms. */
export interface ModelTime {
  /** The user's turns in the bot's chat. */
  chatMs: number;
  /** Handoffs and routines: alone turns, the app open or not. */
  backgroundMs: number;
  /** The background steps wakes ran on battery (`model_ms_battery`, #99): what a battery estimate is made from. */
  batteryMs: number;
}

/** #101: one bot's model time today and over the last 7 local days, today included. */
export interface BotUsage {
  botId: string;
  today: ModelTime;
  week: ModelTime;
}

/** #101: the days a week of usage covers, today included. */
export const USAGE_DAYS = 7;

/**
 * #81 point 9, spec 6.7 and 7: battery per bot is an estimate from model time times a rate measured on a real phone,
 * labeled with that phone. `percentPerHour` is the battery an hour of background model time on battery used there, as
 * `model_ms_battery` counts it.
 */
export interface BatteryMeasurement {
  /** The phone it was measured on, as Settings names it ("Galaxy S26"). */
  phone: string;
  percentPerHour: number;
}

/**
 * The measurement Settings estimates battery from. None yet: the one hourly bot's day on the S26 (#105) hasn't been
 * measured, so Settings shows model time only and no battery number (#81 point 9).
 */
export const BOT_BATTERY_MEASUREMENT: BatteryMeasurement | undefined = undefined;

/**
 * #101: about how much battery `modelMsOnBattery` used, in whole percent, at the measured rate; "<1" when it is more than
 * nothing but under one percent, so a small use never reads as none. Undefined with no measurement: no number to show.
 */
export function batteryEstimate(modelMsOnBattery: number, measured: BatteryMeasurement | undefined): number | "<1" | undefined {
  if (!measured) return undefined;
  const percent = (Math.max(0, modelMsOnBattery) / 3_600_000) * measured.percentPerHour;
  if (percent > 0 && percent < 0.5) return "<1";
  return Math.round(percent);
}

/** The local date `back` days before `day` ("2026-11-11", 6: "2026-11-05"), by the calendar, not by 24 hour steps. */
function daysBefore(day: string, back: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d - back));
  return `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

const KIND_COLUMN: Readonly<Record<ModelTimeKind, string>> = { chat: "model_ms_chat", handoff: "model_ms_handoff", routine: "model_ms_routine" };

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
    async countModelTime(botId, kind, ms) {
      const n = Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : 0;
      const column = KIND_COLUMN[kind];
      await sql.exec(
        `INSERT INTO bot_days (bot_id, day, ${column}) VALUES (?, ?, ?) ON CONFLICT(bot_id, day) DO UPDATE SET ${column} = ${column} + excluded.${column}`,
        [botId, today(), n],
      );
    },
    async usage() {
      const day = today();
      const from = daysBefore(day, USAGE_DAYS - 1);
      const rows = await sql.query<{ botId: string; day: string; chat: number; handoff: number; routine: number; battery: number }>(
        `SELECT bot_id AS botId, day, model_ms_chat AS chat, model_ms_handoff AS handoff, model_ms_routine AS routine, model_ms_battery AS battery
         FROM bot_days WHERE day >= ? AND day <= ? ORDER BY bot_id, day`,
        [from, day],
      );
      const out = new Map<string, BotUsage>();
      for (const r of rows) {
        const u = out.get(r.botId) ?? { botId: r.botId, today: { chatMs: 0, backgroundMs: 0, batteryMs: 0 }, week: { chatMs: 0, backgroundMs: 0, batteryMs: 0 } };
        out.set(r.botId, u);
        for (const span of r.day === day ? [u.today, u.week] : [u.week]) {
          span.chatMs += Number(r.chat);
          span.backgroundMs += Number(r.handoff) + Number(r.routine);
          span.batteryMs += Number(r.battery);
        }
      }
      return [...out.values()];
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
