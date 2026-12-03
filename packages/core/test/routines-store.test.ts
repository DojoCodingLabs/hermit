import { beforeEach, describe, expect, test } from "vitest";
import { nodeSql } from "@hermit/sql-node";
import { MIGRATIONS, migrate } from "../src/schema.ts";
import { createBotsStore, type BotsStore } from "../src/bots-store.ts";
import {
  createRoutinesStore, IDLE_CHECK_IN_MS, IDLE_PAUSE_MS, MAX_ROUTINES_PER_BOT, ROUTINE_RUNS_KEPT, RoutineError,
  type RoutinesStore,
} from "../src/routines-store.ts";
import type { SqlPort } from "../src/ports.ts";

/** Wednesday 2026-11-11 15:00 in Costa Rica (UTC-6, no daylight saving). */
const NOW = Date.UTC(2026, 10, 11, 21, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ZONE = "America/Costa_Rica";

let sql: SqlPort;
let clock: number;
let bots: BotsStore;
let store: RoutinesStore;
let n: number;
const id = () => `r${++n}`;

beforeEach(async () => {
  sql = nodeSql();
  await migrate(sql);
  clock = NOW;
  n = 0;
  bots = createBotsStore(sql, () => clock);
  store = createRoutinesStore(sql, { now: () => clock, timeZone: () => ZONE });
  const none = { sites: [], connectors: [] };
  await bots.create({ id: "b1", name: "Precios", role: "Comparas precios.", grants: ["web_read"], sources: none, mode: null });
  await bots.create({ id: "b2", name: "Noticias", role: "Resumes noticias.", grants: ["web_read"], sources: none, mode: null });
});

describe("migration 19 (routines)", () => {
  test("a database at migration 18 applies only 19: routines, routine_runs and audit.routine_id", async () => {
    const db = nodeSql();
    await migrate(db, MIGRATIONS.filter((m) => m.id <= 18));
    expect(await migrate(db, MIGRATIONS.filter((m) => m.id <= 19))).toEqual([19]);
    const tables = (await db.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")).map((t) => t.name);
    expect(tables).toEqual(expect.arrayContaining(["routines", "routine_runs"]));
    expect((await db.query<{ name: string }>("PRAGMA table_info(audit)")).map((c) => c.name)).toContain("routine_id");
    await expect(db.exec("INSERT INTO routines (id, bot_id, instruction, trust, rule, words, created_at) VALUES ('x', 'b', 'i', 'model', '{}', 'w', 1)")).rejects.toThrow();
    await expect(db.exec("INSERT INTO routine_runs (id, routine_id, bot_id, state, started_at) VALUES ('x', 'r', 'b', 'lost', 1)")).rejects.toThrow();
  });
});

describe("routines store (#97, spec 6.7)", () => {
  test("a routine the user typed is parsed in code and kept as the user's words, with its next run", async () => {
    const r = await store.add({ id: id(), botId: "b1", words: "  revisa los precios cada hora ", trust: "typed" });
    expect(r).toMatchObject({
      botId: "b1", words: "revisa los precios cada hora", instruction: "revisa los precios cada hora", trust: "typed",
      rule: { kind: "every_minutes", minutes: 60 }, active: true, nextRunAt: NOW + HOUR, createdAt: NOW,
    });
    expect(r.taintKind).toBeUndefined();
    expect(await store.list("b1")).toEqual([r]);
    expect(await store.list("b2")).toEqual([]);
  });

  test("words drafted after outside text stay untrusted, with what tainted them", async () => {
    const r = await store.add({ id: id(), botId: "b1", words: "cada mañana manda el resumen", trust: "untrusted", taintKind: "web" });
    expect(r).toMatchObject({ trust: "untrusted", taintKind: "web", rule: { kind: "daily", hour: 8, minute: 0 } });
    // An untrusted routine needs what tainted it.
    await expect(store.add({ id: id(), botId: "b1", words: "cada hora", trust: "untrusted" })).rejects.toThrow();
  });

  test("words with no schedule are refused with the parser's code, and nothing is saved", async () => {
    const err = await store.add({ id: id(), botId: "b1", words: "revisa los precios", trust: "typed" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RoutineError);
    expect(err).toMatchObject({ code: "cant_parse", parse: "unrecognized_schedule" });
    expect(await store.list("b1")).toEqual([]);
  });

  test("a routine for a bot that doesn't exist is refused", async () => {
    await expect(store.add({ id: id(), botId: "nadie", words: "cada hora", trust: "typed" })).rejects.toMatchObject({ code: "not_found" });
  });

  test("a bot holds at most 50 routines: the 51st is refused, another bot still adds", async () => {
    for (let i = 0; i < MAX_ROUTINES_PER_BOT; i++) await store.add({ id: id(), botId: "b1", words: "cada hora", trust: "typed" });
    await expect(store.add({ id: id(), botId: "b1", words: "cada hora", trust: "typed" })).rejects.toMatchObject({ code: "too_many_routines" });
    expect(await store.list("b1")).toHaveLength(50);
    await expect(store.add({ id: id(), botId: "b2", words: "cada hora", trust: "typed" })).resolves.toMatchObject({ botId: "b2" });
  });

  test("update reads the new words again and moves the next run", async () => {
    const r = await store.add({ id: id(), botId: "b1", words: "cada hora", trust: "untrusted", taintKind: "web" });
    clock += 10 * MIN;
    const after = await store.update(r.id, { words: "todos los días a las 8", trust: "typed" });
    // 8:00 tomorrow in Costa Rica is 14:00 UTC.
    expect(after).toMatchObject({ words: "todos los días a las 8", trust: "typed", rule: { kind: "daily", hour: 8, minute: 0 }, nextRunAt: Date.UTC(2026, 10, 12, 14, 0) });
    expect(after.taintKind).toBeUndefined();
    await expect(store.update(r.id, { words: "nunca", trust: "typed" })).rejects.toMatchObject({ code: "cant_parse" });
    await expect(store.update("nope", { words: "cada hora", trust: "typed" })).rejects.toMatchObject({ code: "not_found" });
  });

  test("due lists active routines whose time came, the one that waited longest first; Active off takes one out", async () => {
    const hourly = await store.add({ id: id(), botId: "b1", words: "cada hora", trust: "typed" });
    clock += 5 * MIN;
    const twoHours = await store.add({ id: id(), botId: "b2", words: "cada 2 horas", trust: "typed" });
    clock = NOW;
    expect(await store.due(NOW + 30 * MIN)).toEqual([]);
    expect((await store.due(NOW + 3 * HOUR)).map((r) => r.id)).toEqual([hourly.id, twoHours.id]);

    const off = await store.setActive(hourly.id, false);
    expect(off.active).toBe(false);
    expect((await store.due(NOW + 3 * HOUR)).map((r) => r.id)).toEqual([twoHours.id]);

    // On again, it counts from now: it waits a full interval, never fires at once for the time it was off.
    clock = NOW + 3 * HOUR;
    const on = await store.setActive(hourly.id, true);
    expect(on).toMatchObject({ active: true, nextRunAt: NOW + 4 * HOUR });
    expect((await store.due(NOW + 3 * HOUR)).map((r) => r.id)).toEqual([twoHours.id]);
  });

  test("a scheduled run that ends moves the next run; a test run doesn't", async () => {
    const r = await store.add({ id: id(), botId: "b1", words: "cada hora", trust: "typed" });
    clock = NOW + 2 * HOUR;
    const test = await store.startRun({ id: "t1", routineId: r.id, test: true });
    await store.finishRun(test.id, { state: "done", changed: false, modelMs: 1200 });
    expect((await store.get(r.id))!.nextRunAt).toBe(NOW + HOUR);

    const run = await store.startRun({ id: "s1", routineId: r.id, test: false });
    clock += 2 * MIN;
    await store.finishRun(run.id, { state: "failed", reason: "budget", changed: false, modelMs: 90_000 });
    expect(await store.get(r.id)).toMatchObject({ lastRunAt: NOW + 2 * HOUR, nextRunAt: NOW + 2 * HOUR + 2 * MIN + HOUR });
    expect(await store.runs(r.id)).toEqual([
      { id: "s1", routineId: r.id, botId: "b1", state: "failed", reason: "budget", changed: false, modelMs: 90_000, test: false, startedAt: NOW + 2 * HOUR, endedAt: NOW + 2 * HOUR + 2 * MIN },
      { id: "t1", routineId: r.id, botId: "b1", state: "done", changed: false, modelMs: 1200, test: true, startedAt: NOW + 2 * HOUR, endedAt: NOW + 2 * HOUR },
    ]);
  });

  test("a run starts as running, and only the latest 20 runs stay", async () => {
    const r = await store.add({ id: id(), botId: "b1", words: "cada hora", trust: "typed" });
    const first = await store.startRun({ id: "run-0", routineId: r.id, test: false });
    expect(first).toMatchObject({ state: "running", test: false, startedAt: NOW });
    expect(first.endedAt).toBeUndefined();
    await store.finishRun(first.id, { state: "done", changed: true, modelMs: 10 });
    for (let i = 1; i <= 24; i++) {
      clock += MIN;
      const run = await store.startRun({ id: `run-${i}`, routineId: r.id, test: false });
      await store.finishRun(run.id, { state: "done", changed: i % 2 === 0, modelMs: 10 });
    }
    const kept = await store.runs(r.id);
    expect(kept).toHaveLength(ROUTINE_RUNS_KEPT);
    expect(kept[0]!.id).toBe("run-24");
    expect(kept.at(-1)!.id).toBe("run-5");
    expect(await sql.query("SELECT COUNT(*) AS n FROM routine_runs")).toEqual([{ n: 20 }]);
  });

  test("remove deletes the routine and its runs only", async () => {
    const a = await store.add({ id: id(), botId: "b1", words: "cada hora", trust: "typed" });
    const b = await store.add({ id: id(), botId: "b1", words: "cada 2 horas", trust: "typed" });
    await store.startRun({ id: "ra", routineId: a.id, test: true });
    await store.startRun({ id: "rb", routineId: b.id, test: true });
    await store.remove(a.id);
    expect((await store.list("b1")).map((r) => r.id)).toEqual([b.id]);
    expect((await store.runs(b.id)).map((r) => r.id)).toEqual(["rb"]);
    expect(await sql.query("SELECT id FROM routine_runs")).toEqual([{ id: "rb" }]);
    await expect(store.remove(a.id)).rejects.toMatchObject({ code: "not_found" });
  });

  test("deleting the bot removes its routines and their runs, and leaves other bots'", async () => {
    const a = await store.add({ id: id(), botId: "b1", words: "cada hora", trust: "typed" });
    const b = await store.add({ id: id(), botId: "b2", words: "cada hora", trust: "typed" });
    await store.startRun({ id: "ra", routineId: a.id, test: false });
    await store.startRun({ id: "rb", routineId: b.id, test: false });
    await bots.remove("b1");
    expect(await store.list("b1")).toEqual([]);
    expect(await sql.query("SELECT id FROM routines")).toEqual([{ id: b.id }]);
    expect(await sql.query("SELECT id FROM routine_runs")).toEqual([{ id: "rb" }]);
  });
});

describe("idle routines (spec 6.7)", () => {
  test("7 days without opening the bot marks its routines for a check-in; 3 more with no answer pause them", async () => {
    const a = await store.add({ id: id(), botId: "b1", words: "cada hora", trust: "typed" });
    const other = await store.add({ id: id(), botId: "b2", words: "cada hora", trust: "typed" });
    const opened = new Map([["b1", NOW], ["b2", NOW + 6 * DAY]]);
    const openedAt = (botId: string) => opened.get(botId) ?? 0;

    expect(await store.idle(NOW + IDLE_CHECK_IN_MS - MIN, openedAt)).toEqual({ checkIn: [], paused: [] });
    expect(await store.idle(NOW + IDLE_CHECK_IN_MS, openedAt)).toEqual({ checkIn: ["b1"], paused: [] });
    expect(await store.get(a.id)).toMatchObject({ active: true, checkInAt: NOW + IDLE_CHECK_IN_MS });
    // Asked once: the next pass doesn't ask again.
    expect(await store.idle(NOW + IDLE_CHECK_IN_MS + HOUR, openedAt)).toEqual({ checkIn: [], paused: [] });

    expect(await store.idle(NOW + IDLE_CHECK_IN_MS + IDLE_PAUSE_MS - MIN, openedAt)).toEqual({ checkIn: [], paused: [] });
    expect(await store.idle(NOW + IDLE_CHECK_IN_MS + IDLE_PAUSE_MS, openedAt)).toEqual({ checkIn: [], paused: ["b1"] });
    const paused = await store.get(a.id);
    expect(paused).toMatchObject({ active: false, pausedReason: "idle" });
    expect(paused!.checkInAt).toBeUndefined();
    expect(await store.due(NOW + 30 * DAY)).toEqual([expect.objectContaining({ id: other.id })]);

    // Turned on again by the user: running, and the pause is forgotten.
    const on = await store.setActive(a.id, true);
    expect(on.active).toBe(true);
    expect(on.pausedReason).toBeUndefined();
  });

  test("opening the bot after the check-in answers it: its routines keep running", async () => {
    const a = await store.add({ id: id(), botId: "b1", words: "cada hora", trust: "typed" });
    let openedAt = NOW;
    await store.idle(NOW + IDLE_CHECK_IN_MS, () => openedAt);
    openedAt = NOW + IDLE_CHECK_IN_MS + DAY;
    expect(await store.idle(NOW + IDLE_CHECK_IN_MS + IDLE_PAUSE_MS, () => openedAt)).toEqual({ checkIn: [], paused: [] });
    const kept = await store.get(a.id);
    expect(kept!.active).toBe(true);
    expect(kept!.checkInAt).toBeUndefined();
  });

  test("routines the user turned off are never asked about", async () => {
    const a = await store.add({ id: id(), botId: "b1", words: "cada hora", trust: "typed" });
    await store.setActive(a.id, false);
    expect(await store.idle(NOW + 30 * DAY, () => NOW)).toEqual({ checkIn: [], paused: [] });
  });
});
