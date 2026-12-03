/**
 * #91 (spec 6.5, decided in #79 point 5 and #81 points 1, 2 and 6): the daily handoff budget, counted in `bot_days`
 * (migration 22) by the local date in the phone's zone, and the near-empty replies that close a handoff in silence.
 * Synthetic names only.
 */
import { beforeEach, describe, expect, test } from "vitest";
import { nodeSql } from "@hermit/sql-node";
import {
  BOT_BATTERY_MEASUREMENT, batteryEstimate, createBotDays, HANDOFF_TURNS_PER_DAY, localDay, MAX_BOTS, MAX_PINS, migrate, MIGRATIONS, quietReply,
  type BotDays, type SqlPort,
} from "../src/index.ts";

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
  test("a database at migration 21 applies 22, with the counters' table and the two marks", async () => {
    const db = nodeSql();
    await migrate(db, MIGRATIONS.filter((m) => m.id <= 21));
    expect(await migrate(db)).toEqual([22, 23]);
    const cols = async (table: string) => (await db.query<{ name: string }>(`PRAGMA table_info(${table})`)).map((c) => c.name);
    expect((await cols("bot_days")).slice(0, 7)).toEqual(["bot_id", "day", "handoff_turns", "routine_turns", "model_ms_battery", "model_ms_charging", "wakes"]);
    expect(await cols("sessions")).toContain("read_at");
    expect(await cols("bots")).toContain("opened_at");
  });
});

describe("migration 23 (model time by kind, #101)", () => {
  test("a database at migration 22 applies 23: bot_days gains the model time of the user's turns, handoffs and routines", async () => {
    const db = nodeSql();
    await migrate(db, MIGRATIONS.filter((m) => m.id <= 22));
    await db.exec("INSERT INTO bot_days (bot_id, day, model_ms_battery) VALUES ('b1', '2026-11-10', 5000)");
    expect(await migrate(db)).toEqual([23]);
    const cols = (await db.query<{ name: string }>("PRAGMA table_info(bot_days)")).map((c) => c.name);
    expect(cols.slice(7)).toEqual(["model_ms_chat", "model_ms_handoff", "model_ms_routine"]);
    // A row kept from before starts the new counters at zero.
    expect(await db.query("SELECT model_ms_battery, model_ms_chat, model_ms_handoff, model_ms_routine FROM bot_days")).toEqual([
      { model_ms_battery: 5000, model_ms_chat: 0, model_ms_handoff: 0, model_ms_routine: 0 },
    ]);
    await expect(db.exec("UPDATE bot_days SET model_ms_chat = -1")).rejects.toThrow();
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

describe("model time by bot and kind (#101, #81 point 9)", () => {
  const DAY = 24 * HOUR;
  const zero = { chatMs: 0, backgroundMs: 0, batteryMs: 0 };

  test("each turn's model time adds up per bot and per kind: the user's in chat, handoffs and routines in the background", async () => {
    await days.countModelTime("b1", "chat", 12_000);
    await days.countModelTime("b1", "chat", 8_000);
    await days.countModelTime("b1", "handoff", 30_000);
    await days.countModelTime("b1", "routine", 45_000);
    await days.countModelTime("b2", "routine", 5_000.4);
    expect(await sql.query("SELECT bot_id, model_ms_chat, model_ms_handoff, model_ms_routine FROM bot_days ORDER BY bot_id")).toEqual([
      { bot_id: "b1", model_ms_chat: 20_000, model_ms_handoff: 30_000, model_ms_routine: 45_000 },
      { bot_id: "b2", model_ms_chat: 0, model_ms_handoff: 0, model_ms_routine: 5_000 },
    ]);
    // Model time never takes a handoff slot.
    expect(await days.handoffTurns("b1")).toBe(0);
    expect(await days.usage()).toEqual([
      { botId: "b1", today: { chatMs: 20_000, backgroundMs: 75_000, batteryMs: 0 }, week: { chatMs: 20_000, backgroundMs: 75_000, batteryMs: 0 } },
      { botId: "b2", today: { chatMs: 0, backgroundMs: 5_000, batteryMs: 0 }, week: { chatMs: 0, backgroundMs: 5_000, batteryMs: 0 } },
    ]);
  });

  test("by day: today is the local date, and the week is today and the 6 local days before it", async () => {
    // 2026-11-04, eight local days back: outside the week.
    clock = NOW - 7 * DAY;
    await days.countModelTime("b1", "chat", 99_000);
    // 2026-11-05, the oldest day in the week.
    clock = NOW - 6 * DAY;
    await days.countModelTime("b1", "chat", 10_000);
    await days.countWake("b1", { routine: true, modelMs: 7_000, charging: false });
    // 2026-11-10, yesterday.
    clock = NOW - DAY;
    await days.countModelTime("b1", "routine", 20_000);
    // Today, 2026-11-11 (18:00 in Costa Rica, already the 12th in UTC).
    clock = NOW;
    await days.countModelTime("b1", "chat", 3_000);
    await days.countWake("b1", { routine: true, modelMs: 4_000, charging: false });
    await days.countWake("b1", { routine: true, modelMs: 6_000, charging: true });
    expect(await days.usage()).toEqual([
      { botId: "b1", today: { chatMs: 3_000, backgroundMs: 0, batteryMs: 4_000 }, week: { chatMs: 13_000, backgroundMs: 20_000, batteryMs: 11_000 } },
    ]);
    // Six hours on it is the 12th locally: today starts from zero, and the 5th has left the week.
    clock = NOW + 6 * HOUR;
    expect(await days.usage()).toEqual([
      { botId: "b1", today: zero, week: { chatMs: 3_000, backgroundMs: 20_000, batteryMs: 4_000 } },
    ]);
  });

  test("a bot with nothing in the week isn't listed, and a negative or unreadable time counts as none", async () => {
    clock = NOW - 9 * DAY;
    await days.countModelTime("b1", "chat", 5_000);
    clock = NOW;
    await days.countModelTime("b2", "chat", -5);
    await days.countModelTime("b2", "handoff", Number.NaN);
    expect(await days.usage()).toEqual([{ botId: "b2", today: zero, week: zero }]);
  });

  test("a row holds a bot id, a date and numbers: no words, no content", async () => {
    await days.countModelTime("b1", "chat", 12_000);
    await days.countWake("b1", { routine: true, modelMs: 4_000, charging: false });
    const [row] = await sql.query<Record<string, unknown>>("SELECT * FROM bot_days");
    const { bot_id, day, ...counters } = row!;
    expect([bot_id, day]).toEqual(["b1", "2026-11-11"]);
    expect(Object.values(counters).every((n) => typeof n === "number" && Number.isInteger(n))).toBe(true);
  });
});

describe("battery by bot (#81 point 9, spec 6.7 and 7)", () => {
  test("no measurement on a phone yet (#105), so no battery number is shown", () => {
    expect(BOT_BATTERY_MEASUREMENT).toBeUndefined();
    expect(batteryEstimate(3_600_000, undefined)).toBeUndefined();
  });

  test("once measured, it is background model time on battery times the measured rate, rounded", () => {
    const measured = { phone: "Phone Model X", percentPerHour: 4 };
    // An hour at 4% an hour.
    expect(batteryEstimate(3_600_000, measured)).toBe(4);
    // 45 minutes: 3%.
    expect(batteryEstimate(45 * 60_000, measured)).toBe(3);
    // 5 minutes is a third of a percent: under 1, never rounded down to a clean zero.
    expect(batteryEstimate(5 * 60_000, measured)).toBe("<1");
    expect(batteryEstimate(0, measured)).toBe(0);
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
