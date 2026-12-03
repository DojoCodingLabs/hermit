/**
 * #91 (spec 6.5, decided in #79 point 5 and #81 points 1, 2 and 6): the daily handoff budget, counted in `bot_days`
 * (migration 22) by the local date in the phone's zone, and the near-empty replies that close a handoff in silence.
 * Synthetic names only.
 */
import { beforeEach, describe, expect, test } from "vitest";
import { nodeSql } from "@hermit/sql-node";
import { createBotDays, HANDOFF_TURNS_PER_DAY, localDay, MAX_BOTS, MAX_PINS, migrate, MIGRATIONS, quietReply, type BotDays, type SqlPort } from "../src/index.ts";

const ZONE = "America/Costa_Rica";
/** 2026-11-12 00:00 UTC is 2026-11-11 18:00 in Costa Rica. */
const NOW = Date.UTC(2026, 10, 12, 0, 0);
const HOUR = 3_600_000;

let sql: SqlPort;
let clock: number;
let days: BotDays;

beforeEach(async () => {
  sql = nodeSql();
  await migrate(sql);
  clock = NOW;
  days = createBotDays(sql, { now: () => clock, timeZone: () => ZONE });
});

describe("migration 22 (bot_days, #79 points 5 and 7)", () => {
  test("a database at migration 20 applies 22, with the counters' table and the two marks", async () => {
    const db = nodeSql();
    await migrate(db, MIGRATIONS.filter((m) => m.id <= 20));
    expect(await migrate(db)).toEqual([22]);
    const cols = async (table: string) => (await db.query<{ name: string }>(`PRAGMA table_info(${table})`)).map((c) => c.name);
    expect(await cols("bot_days")).toEqual(["bot_id", "day", "handoff_turns", "routine_turns", "model_ms_battery", "model_ms_charging", "wakes"]);
    expect(await cols("sessions")).toContain("read_at");
    expect(await cols("bots")).toContain("opened_at");
  });
});

describe("the day is the local date in the phone's zone (#81 point 2)", () => {
  test("local midnight, not UTC's, starts a new day", () => {
    expect(localDay(NOW, ZONE)).toBe("2026-11-11");
    expect(localDay(NOW + 5 * HOUR + 59 * 60_000, ZONE)).toBe("2026-11-11");
    expect(localDay(NOW + 6 * HOUR, ZONE)).toBe("2026-11-12");
  });
});

describe("the daily budget of handoff turns (spec 6.5)", () => {
  test("is 24, a constant next to MAX_BOTS and MAX_PINS", () => {
    expect([HANDOFF_TURNS_PER_DAY, MAX_BOTS, MAX_PINS]).toEqual([24, 50, 2]);
  });

  test("counts each bot's handoff turns today, apart from other bots and other days", async () => {
    expect(await days.handoffTurns("b1")).toBe(0);
    expect(await days.countHandoff("b1")).toBe(1);
    expect(await days.countHandoff("b1")).toBe(2);
    expect(await days.countHandoff("b2")).toBe(1);
    expect([await days.handoffTurns("b1"), await days.handoffTurns("b2")]).toEqual([2, 1]);
    clock = NOW + 6 * HOUR;
    expect(await days.handoffTurns("b1")).toBe(0);
    const rows = await sql.query<{ bot_id: string; day: string; handoff_turns: number; routine_turns: number }>(
      "SELECT bot_id, day, handoff_turns, routine_turns FROM bot_days ORDER BY bot_id",
    );
    expect(rows).toEqual([
      { bot_id: "b1", day: "2026-11-11", handoff_turns: 2, routine_turns: 0 },
      { bot_id: "b2", day: "2026-11-11", handoff_turns: 1, routine_turns: 0 },
    ]);
  });

  test("a bot is out of budget once it took 24 today, and has it again the next local day", async () => {
    for (let i = 0; i < HANDOFF_TURNS_PER_DAY - 1; i++) await days.countHandoff("b1");
    expect(await days.outOfBudget("b1")).toBe(false);
    await days.countHandoff("b1");
    expect(await days.outOfBudget("b1")).toBe(true);
    clock = NOW + 6 * HOUR;
    expect(await days.outOfBudget("b1")).toBe(false);
  });
});

describe("taking a slot is one step (#186 review)", () => {
  test("two takes at 23 of 24 at once: exactly one gets the last slot, and the count stops at 24", async () => {
    for (let i = 0; i < HANDOFF_TURNS_PER_DAY - 1; i++) await days.countHandoff("b1");
    const took = await Promise.all([days.takeHandoff("b1"), days.takeHandoff("b1")]);
    expect(took.filter(Boolean)).toHaveLength(1);
    expect(await days.handoffTurns("b1")).toBe(HANDOFF_TURNS_PER_DAY);
    expect(await days.takeHandoff("b1")).toBe(false);
    expect(await days.handoffTurns("b1")).toBe(HANDOFF_TURNS_PER_DAY);
  });

  test("the user's Run lifts the budget explicitly, and the turn still counts", async () => {
    for (let i = 0; i < HANDOFF_TURNS_PER_DAY; i++) await days.countHandoff("b1");
    expect(await days.takeHandoff("b1", { lift: true })).toBe(true);
    expect(await days.handoffTurns("b1")).toBe(HANDOFF_TURNS_PER_DAY + 1);
  });

  test("a fresh day starts from its first slot", async () => {
    expect(await days.takeHandoff("b1")).toBe(true);
    expect(await days.handoffTurns("b1")).toBe(1);
  });
});

describe("wakes and model time (#99, spec 7, #81 points 1 and 9)", () => {
  test("a wake's step counts per bot: the wake, a routine turn, and its model time on battery or while charging", async () => {
    await days.countWake("b1", { routine: true, modelMs: 40_000, charging: false });
    await days.countWake("b1", { routine: false, modelMs: 20_000, charging: true });
    await days.countWake("b2", { routine: true, modelMs: 30_000.6, charging: false });
    expect(await sql.query("SELECT bot_id, day, handoff_turns, routine_turns, model_ms_battery, model_ms_charging, wakes FROM bot_days ORDER BY bot_id")).toEqual([
      { bot_id: "b1", day: "2026-11-11", handoff_turns: 0, routine_turns: 1, model_ms_battery: 40_000, model_ms_charging: 20_000, wakes: 2 },
      { bot_id: "b2", day: "2026-11-11", handoff_turns: 0, routine_turns: 1, model_ms_battery: 30_001, model_ms_charging: 0, wakes: 1 },
    ]);
    // Routine turns never count toward the 24 handoff turns (#81 point 1).
    expect(await days.handoffTurns("b1")).toBe(0);
  });

  test("today's battery model time is summed across every bot, and a new local day starts from zero", async () => {
    expect(await days.batteryModelMs()).toBe(0);
    await days.countWake("b1", { routine: true, modelMs: 40_000, charging: false });
    await days.countWake("b2", { routine: true, modelMs: 30_000, charging: false });
    await days.countWake("b2", { routine: true, modelMs: 99_000, charging: true });
    expect(await days.batteryModelMs()).toBe(70_000);
    clock = NOW + 7 * HOUR;
    expect(await days.batteryModelMs()).toBe(0);
  });

  test("a negative or unreadable time counts as none", async () => {
    await days.countWake("b1", { routine: true, modelMs: -5, charging: false });
    await days.countWake("b1", { routine: true, modelMs: Number.NaN, charging: false });
    expect(await days.batteryModelMs()).toBe(0);
  });
});

describe("silence over noise (#81 point 6)", () => {
  test.each([
    "", "   ", ".", "…", "ok", "OK.", "Ok 👍", "👍", "sí", "no", "vale", "Listo!", "gracias", "¡Gracias!", "Entendido.", "De acuerdo",
    "nada", "okay", "Thanks!", "got it", "Got it.", "noted", "Done.", "nothing",
  ])("%j closes the task with no message", (text) => {
    expect(quietReply(text)).toBe(true);
  });

  test.each(["Hay tren cada hora.", "Arroz con leche.", "Listo, reservé el hotel en Oporto.", "Thanks, the train leaves at 9.", "15:30", "Lisboa"])(
    "%j is a real answer and still posts",
    (text) => {
      expect(quietReply(text)).toBe(false);
    },
  );
});
