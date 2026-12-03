/**
 * #99 (spec 6.7 and 7, Q202): one pass of `hermit-bots-wake`. One pass at a time with the night shift (its run lock),
 * the plan from @hermit/night on the device's readings and what waits, then one small step: a handoff that waits, or
 * the routine that waited longest, as an alone turn; its run and model time are recorded and the lock released.
 * Synthetic names only.
 */
import { describe, expect, test, vi } from "vitest";
import { createBotDays, HANDOFF_TURNS_PER_DAY, localDay } from "@hermit/core";
import { createNightLock, type DeviceState } from "@hermit/night";
import { NOW, setup, type World } from "./bot-harness.ts";

const HOUR = 3_600_000;
const MIN = 60_000;
const ZONE = "America/Costa_Rica";
/** NOW is 18:00 in Costa Rica: seven hours later is 1:00 the next local day. */
const NEXT_DAY = NOW + 7 * HOUR;
const BATTERY: DeviceState = { charging: false, batteryPercent: 80, thermalStatus: 0, screenOn: true, network: "cellular", powerSave: false };
const CHARGING: DeviceState = { ...BATTERY, charging: true };
const MSG = (bot: string, request: string) => JSON.stringify({ choice: "message_bot", args: { bot, request } });
const REPLY = (result: string) => JSON.stringify({ choice: "reply_to_bot", args: { result } });

const days = (w: World) => createBotDays(w.sql, { now: () => w.now, timeZone: () => ZONE });
const wake = (w: World, device: DeviceState, aborted?: () => boolean) =>
  w.hermit.botsWake.run({ conditions: () => device, ...(aborted ? { aborted } : {}) });
const dayRow = async (w: World, botId: string) =>
  (await w.sql.query("SELECT handoff_turns, routine_turns, model_ms_battery, model_ms_charging, wakes FROM bot_days WHERE bot_id = ? AND day = ?", [botId, localDay(w.now, ZONE)]))[0];

/** An hourly routine for Viajes, added at NOW: due from NOW + 1 hour. */
async function hourly(w: World, words = "revisa los trenes a Oporto cada hora"): Promise<string> {
  const r = await w.hermit.bots.addRoutine("b1", words);
  if (r.kind !== "done") throw new Error("expected done");
  return r.routine.id;
}

describe("a due routine on battery", () => {
  test("runs as one alone turn of its bot, records a scheduled run and its model time on battery, and moves its next run", async () => {
    const w = await setup(['{"choice":"respond"}', "Sin novedades."], { hold: true });
    const id = await hourly(w);
    w.now = NOW + HOUR + 5 * MIN;
    const started = w.now;
    const pass = wake(w, BATTERY);
    await vi.waitFor(() => expect(w.requests).toHaveLength(1));
    // The turn's model call takes 40 seconds.
    w.now = started + 40_000;
    w.release();
    expect(await pass).toEqual({ ran: true, charging: false, step: { kind: "routine", routineId: id } });

    // One alone turn: a fresh unattended session of Viajes, at routine priority.
    expect(w.held).toEqual(["routine"]);
    expect(await w.sql.query("SELECT bot_id FROM sessions WHERE attended = 0")).toEqual([{ bot_id: "b1" }]);
    const [run] = await w.hermit.bots.routineRuns(id);
    expect(run).toMatchObject({ routineId: id, botId: "b1", state: "done", test: false, startedAt: started, modelMs: 40_000 });
    // Its last run and outcome are kept, and its next run is counted from now on the battery floor.
    const [view] = await w.hermit.bots.routines("b1");
    expect(view).toMatchObject({ lastRunAt: started, nextRunAt: started + 40_000 + HOUR, lastRun: { state: "done", test: false } });
    // Counted for Viajes today: one wake, one routine turn, 40 s on battery, and no handoff turn.
    expect(await dayRow(w, "b1")).toEqual({ handoff_turns: 0, routine_turns: 1, model_ms_battery: 40_000, model_ms_charging: 0, wakes: 1 });
    expect(await days(w).batteryModelMs()).toBe(40_000);
  });

  test("on battery the next step waits an hour; while charging, 15 minutes", async () => {
    const w = await setup(['{"choice":"respond"}', "Sin novedades.", '{"choice":"respond"}', "Sin novedades."]);
    const first = await hourly(w);
    await w.hermit.bots.addRoutine("b2", "busca recetas con arroz cada hora");
    w.now = NOW + HOUR;
    expect(await wake(w, BATTERY)).toMatchObject({ ran: true, step: { routineId: first } });
    // The other routine is due too, but on battery the next step waits an hour after the last.
    w.now = NOW + HOUR + 15 * MIN;
    expect(await wake(w, BATTERY)).toEqual({ ran: false, reason: "too_soon" });
    // While charging, 15 minutes is enough.
    expect(await wake(w, CHARGING)).toMatchObject({ ran: true, charging: true, step: { kind: "routine" } });
    expect(await dayRow(w, "b2")).toMatchObject({ routine_turns: 1, wakes: 1 });
  });
});

describe("the guards", () => {
  test.each<[string, DeviceState, string]>([
    ["at 29% battery", { ...BATTERY, batteryPercent: 29 }, "battery_low"],
    ["at thermal status 2", { ...BATTERY, thermalStatus: 2 }, "hot"],
    ["in battery saver", { ...BATTERY, powerSave: true }, "power_save"],
    ["when a reading is missing", { ...BATTERY, batteryPercent: Number.NaN }, "battery_low"],
  ])("%s nothing runs, nothing is recorded, and the lock is free again", async (_, device, reason) => {
    const w = await setup([]);
    const id = await hourly(w);
    w.now = NOW + 2 * HOUR;
    expect(await wake(w, device)).toEqual({ ran: false, reason });
    expect(w.requests).toHaveLength(0);
    expect(await w.hermit.bots.routineRuns(id)).toEqual([]);
    expect(await w.sql.query("SELECT * FROM bot_days")).toEqual([]);
    expect(await createNightLock(w.sql).acquire("someone", w.now)).toBe(true);
  });

  test("45 minutes of battery model time today, across bots, stops it on battery; charging runs", async () => {
    const w = await setup(['{"choice":"respond"}', "Sin novedades."]);
    await hourly(w);
    w.now = NOW + 2 * HOUR;
    await days(w).countWake("b2", { routine: true, modelMs: 45 * MIN, charging: false });
    expect(await wake(w, BATTERY)).toEqual({ ran: false, reason: "battery_budget" });
    expect(await wake(w, CHARGING)).toMatchObject({ ran: true, charging: true });
  });

  test("nothing due: nothing runs", async () => {
    const w = await setup([]);
    await hourly(w);
    expect(await wake(w, BATTERY)).toEqual({ ran: false, reason: "nothing_due" });
  });
});

describe("one pass at a time with the night shift", () => {
  test("while another pass holds the run lock, the wake does nothing; after a pass, the lock is free", async () => {
    const w = await setup(['{"choice":"respond"}', "Sin novedades."]);
    await hourly(w);
    w.now = NOW + 2 * HOUR;
    const lock = createNightLock(w.sql);
    expect(await lock.acquire("night-pass", w.now)).toBe(true);
    expect(await wake(w, BATTERY)).toEqual({ ran: false, reason: "busy" });
    expect(w.requests).toHaveLength(0);
    await lock.release("night-pass");
    expect((await wake(w, BATTERY)).ran).toBe(true);
    expect(await lock.acquire("night-pass", w.now)).toBe(true);
  });

  test("once an erase began, nothing runs and nothing is written", async () => {
    const w = await setup([]);
    const id = await hourly(w);
    w.now = NOW + 2 * HOUR;
    expect(await wake(w, BATTERY, () => true)).toEqual({ ran: false, reason: "aborted" });
    expect(await w.hermit.bots.routineRuns(id)).toEqual([]);
    expect(await w.sql.query("SELECT key FROM settings WHERE key LIKE 'night.lock' OR key LIKE 'bots.wake%'")).toEqual([]);
  });
});

describe("a handoff before a routine, then the routine that waited longest", () => {
  test("a handoff that waited past yesterday's budget runs first; the routine runs on the next wake", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes"), REPLY("Hay tren cada hora.")]);
    for (let i = 0; i < HANDOFF_TURNS_PER_DAY; i++) await days(w).countHandoff("b1");
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes");
    const [waiting] = await w.hermit.handoffs.idle();
    expect(waiting).toMatchObject({ state: "TASK_STATE_SUBMITTED", waiting: true });
    const id = await hourly(w);

    w.now = NEXT_DAY;
    expect(await wake(w, BATTERY)).toEqual({ ran: true, charging: false, step: { kind: "handoff", taskId: waiting!.taskId } });
    expect(await w.sql.query("SELECT state FROM a2a_tasks WHERE id = ?", [waiting!.taskId])).toEqual([{ state: "TASK_STATE_COMPLETED" }]);
    expect(await w.hermit.bots.routineRuns(id)).toEqual([]);
    // Counted for the receiver: one handoff turn, one wake, no routine turn.
    expect(await dayRow(w, "b1")).toMatchObject({ handoff_turns: 1, routine_turns: 0, wakes: 1 });

    w.say('{"choice":"respond"}', "Sin novedades.");
    w.now = NEXT_DAY + 15 * MIN;
    expect(await wake(w, CHARGING)).toEqual({ ran: true, charging: true, step: { kind: "routine", routineId: id } });
  });

  test("among due routines, the one that waited longest goes first", async () => {
    const w = await setup(['{"choice":"respond"}', "Sin novedades."]);
    const late = await hourly(w);
    const early = await hourly(w, "revisa los vuelos a Lisboa cada hora");
    // Its run came 40 minutes earlier: it has waited longest, though it was added last.
    await w.sql.exec("UPDATE routines SET next_run_at = ? WHERE id = ?", [NOW + 20 * MIN, early]);
    w.now = NOW + 2 * HOUR;
    expect(await wake(w, BATTERY)).toMatchObject({ ran: true, step: { routineId: early } });
    expect(await w.hermit.bots.routineRuns(late)).toEqual([]);
  });
});

describe("whether the native job is needed", () => {
  test("only with an active routine or a handoff that waits", async () => {
    const w = await setup([]);
    expect(await w.hermit.botsWake.wanted()).toBe(false);
    const id = await hourly(w);
    expect(await w.hermit.botsWake.wanted()).toBe(true);
    await w.hermit.bots.setRoutineActive(id, false);
    expect(await w.hermit.botsWake.wanted()).toBe(false);
  });
});

describe("the idle check-ins (#100, spec 6.7)", () => {
  test("every pass runs the idle rule, even one the guards hold back, and runs no bot for it", async () => {
    const w = await setup([]);
    await hourly(w);
    w.now = NOW + 7 * 24 * HOUR;
    const hot: DeviceState = { ...BATTERY, thermalStatus: 3 };
    expect(await wake(w, hot)).toMatchObject({ ran: false });
    expect(await w.sql.query("SELECT bot_id, kind, fields FROM bot_cards WHERE kind = 'check_in' AND status = 'open'")).toEqual([
      { bot_id: "b1", kind: "check_in", fields: JSON.stringify({ state: "idle" }) },
    ]);
    expect(w.requests).toEqual([]);
  });
});
