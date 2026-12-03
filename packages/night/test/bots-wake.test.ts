/**
 * #99 (spec 6.7 and 7, Q202, decided in #81 point 1): whether a wake of `hermit-bots-wake` runs a bot, and what. Pure:
 * the device's readings, what waits and the day's battery model time in, one step or a pause reason out.
 */
import { describe, expect, test } from "vitest";
import {
  BATTERY_FLOOR_PERCENT, BOTS_BATTERY_GAP_MS, BOTS_BATTERY_MODEL_MS_PER_DAY, BOTS_CHARGING_GAP_MS, BOTS_WAKE_PERIOD_MINUTES,
  botsScheduleAction, botsWakePlan, BOTS_WAKE_WORK, THERMAL_PAUSE_STATUS, UNKNOWN_DEVICE, type BotsWakeState, type DeviceState,
} from "../src/index.ts";

const NOW = Date.UTC(2026, 10, 12, 15, 0);
const MIN = 60_000;
/** On battery, cool, battery saver off: every guard clear. */
const BATTERY: DeviceState = { charging: false, batteryPercent: 80, thermalStatus: 0, screenOn: true, network: "cellular", powerSave: false };
const CHARGING: DeviceState = { ...BATTERY, charging: true };
/** One routine due ten minutes ago, nothing else. */
const ONE_DUE: BotsWakeState = { batteryModelMsToday: 0, handoffs: [], routines: [{ id: "r1", nextRunAt: NOW - 10 * MIN }] };

describe("the guards: paused below 30%, when warm, in battery saver, and when a reading is missing", () => {
  test("every guard clear: the due routine runs", () => {
    expect(botsWakePlan(BATTERY, ONE_DUE, NOW)).toEqual({ run: true, charging: false, step: { kind: "routine", routineId: "r1" } });
  });

  test(`at ${BATTERY_FLOOR_PERCENT - 1}% it pauses; at ${BATTERY_FLOOR_PERCENT}% it runs`, () => {
    expect(botsWakePlan({ ...BATTERY, batteryPercent: 29 }, ONE_DUE, NOW)).toEqual({ run: false, reason: "battery_low" });
    expect(botsWakePlan({ ...BATTERY, batteryPercent: 30 }, ONE_DUE, NOW).run).toBe(true);
    // Charging doesn't lift the floor.
    expect(botsWakePlan({ ...CHARGING, batteryPercent: 29 }, ONE_DUE, NOW)).toEqual({ run: false, reason: "battery_low" });
  });

  test(`at thermal status ${THERMAL_PAUSE_STATUS} it pauses; at 1 it runs`, () => {
    expect(botsWakePlan({ ...BATTERY, thermalStatus: 2 }, ONE_DUE, NOW)).toEqual({ run: false, reason: "hot" });
    expect(botsWakePlan({ ...CHARGING, thermalStatus: 3 }, ONE_DUE, NOW)).toEqual({ run: false, reason: "hot" });
    expect(botsWakePlan({ ...BATTERY, thermalStatus: 1 }, ONE_DUE, NOW).run).toBe(true);
  });

  test("in battery saver it pauses, charging or not", () => {
    expect(botsWakePlan({ ...BATTERY, powerSave: true }, ONE_DUE, NOW)).toEqual({ run: false, reason: "power_save" });
    expect(botsWakePlan({ ...CHARGING, powerSave: true }, ONE_DUE, NOW)).toEqual({ run: false, reason: "power_save" });
  });

  test("a reading that can't be read blocks, as blockers() does", () => {
    expect(botsWakePlan({ ...BATTERY, batteryPercent: Number.NaN }, ONE_DUE, NOW)).toEqual({ run: false, reason: "battery_low" });
    expect(botsWakePlan({ ...BATTERY, thermalStatus: Number.NaN }, ONE_DUE, NOW)).toEqual({ run: false, reason: "hot" });
    expect(botsWakePlan({ ...BATTERY, powerSave: undefined }, ONE_DUE, NOW)).toEqual({ run: false, reason: "power_save" });
    expect(botsWakePlan(UNKNOWN_DEVICE, ONE_DUE, NOW).run).toBe(false);
  });

  test("heat is said first when several guards fail", () => {
    expect(botsWakePlan({ ...BATTERY, thermalStatus: 4, batteryPercent: 5, powerSave: true }, ONE_DUE, NOW)).toEqual({ run: false, reason: "hot" });
  });
});

describe("how often: at most hourly on battery, every 15 minutes while charging", () => {
  test("the native job wakes every 15 minutes, WorkManager's floor", () => {
    expect(BOTS_WAKE_PERIOD_MINUTES).toBe(15);
    expect(BOTS_CHARGING_GAP_MS).toBe(15 * MIN);
    expect(BOTS_BATTERY_GAP_MS).toBe(60 * MIN);
  });

  test("on battery, a step 59 minutes ago means wait; 60 minutes ago it runs", () => {
    expect(botsWakePlan(BATTERY, { ...ONE_DUE, lastStepAt: NOW - 59 * MIN }, NOW)).toEqual({ run: false, reason: "too_soon" });
    expect(botsWakePlan(BATTERY, { ...ONE_DUE, lastStepAt: NOW - 60 * MIN }, NOW).run).toBe(true);
  });

  test("while charging, a step 14 minutes ago means wait; 15 minutes ago it runs", () => {
    expect(botsWakePlan(CHARGING, { ...ONE_DUE, lastStepAt: NOW - 14 * MIN }, NOW)).toEqual({ run: false, reason: "too_soon" });
    expect(botsWakePlan(CHARGING, { ...ONE_DUE, lastStepAt: NOW - 15 * MIN }, NOW)).toEqual({ run: true, charging: true, step: { kind: "routine", routineId: "r1" } });
  });

  test("a step stamped in the future (the clock moved back) is ignored, so a wrong clock never holds every later wake", () => {
    expect(botsWakePlan(BATTERY, { ...ONE_DUE, lastStepAt: NOW + 5 * 60 * MIN }, NOW).run).toBe(true);
  });
});

describe(`the battery budget: ${BOTS_BATTERY_MODEL_MS_PER_DAY / MIN} minutes of background model time a day on battery`, () => {
  test("at 45 minutes on battery it stops; one millisecond under, it runs", () => {
    expect(BOTS_BATTERY_MODEL_MS_PER_DAY).toBe(45 * MIN);
    expect(botsWakePlan(BATTERY, { ...ONE_DUE, batteryModelMsToday: 45 * MIN }, NOW)).toEqual({ run: false, reason: "battery_budget" });
    expect(botsWakePlan(BATTERY, { ...ONE_DUE, batteryModelMsToday: 45 * MIN - 1 }, NOW).run).toBe(true);
  });

  test("while charging there is no daily cap beyond the heat guard", () => {
    expect(botsWakePlan(CHARGING, { ...ONE_DUE, batteryModelMsToday: 300 * MIN }, NOW).run).toBe(true);
  });
});

describe("what runs: one step, a handoff before a routine, then the routine that waited longest", () => {
  test("nothing due: nothing runs", () => {
    expect(botsWakePlan(BATTERY, { batteryModelMsToday: 0, handoffs: [], routines: [] }, NOW)).toEqual({ run: false, reason: "nothing_due" });
  });

  test("a waiting handoff goes before a due routine", () => {
    const state: BotsWakeState = { ...ONE_DUE, handoffs: ["t1", "t2"] };
    expect(botsWakePlan(BATTERY, state, NOW)).toEqual({ run: true, charging: false, step: { kind: "handoff", taskId: "t1" } });
  });

  test("among routines, the one whose run came first waited longest and goes first, whatever the order given", () => {
    const state: BotsWakeState = {
      batteryModelMsToday: 0, handoffs: [],
      routines: [{ id: "r-new", nextRunAt: NOW - 5 * MIN }, { id: "r-old", nextRunAt: NOW - 90 * MIN }, { id: "r-mid", nextRunAt: NOW - 30 * MIN }],
    };
    expect(botsWakePlan(BATTERY, state, NOW)).toEqual({ run: true, charging: false, step: { kind: "routine", routineId: "r-old" } });
  });

  test("a routine whose time hasn't come is not due", () => {
    expect(botsWakePlan(BATTERY, { batteryModelMsToday: 0, handoffs: [], routines: [{ id: "r1", nextRunAt: NOW + MIN }] }, NOW)).toEqual({ run: false, reason: "nothing_due" });
  });
});

describe("the native job: scheduled only while something may need it", () => {
  test("its unique name sits next to the night shift's", () => {
    expect(BOTS_WAKE_WORK).toBe("hermit-bots-wake");
  });

  test("enqueued when wanted and not scheduled, cancelled when not wanted and scheduled, left alone otherwise", () => {
    expect(botsScheduleAction(true, false)).toBe("enqueue");
    expect(botsScheduleAction(false, true)).toBe("cancel");
    expect(botsScheduleAction(true, true)).toBe("none");
    expect(botsScheduleAction(false, false)).toBe("none");
  });
});
