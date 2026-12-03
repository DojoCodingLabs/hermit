/**
 * Routines on `Hermit.bots` (#97): add from the user's words (trusted, spec 7), at most 50 a bot, Active on and off,
 * the latest 20 runs, Test as one alone turn that records a run (#83 point 6), and a bot's delete taking its routines.
 */
import { describe, expect, test, vi } from "vitest";
import { createRoutinesStore, MAX_ROUTINES_PER_BOT, ROUTINE_RUNS_KEPT } from "@hermit/core";
import { NOW, setup } from "./bot-harness.ts";

const RECALL = (query: string) => JSON.stringify({ choice: "recall", args: { query } });
const HOUR = 3_600_000;
const userWords = (req: { messages: Array<{ role: string; content: string }> }) => req.messages.find((m) => m.role === "user")?.content ?? "";

describe("routines on Hermit.bots (#97)", () => {
  test("a routine the user typed is read in code, saved as trusted, and logged by ids and a code only", async () => {
    const w = await setup([]);
    const r = await w.hermit.bots.addRoutine("b1", "revisa los vuelos a Lisboa cada hora");
    if (r.kind !== "done") throw new Error(`expected done, got ${r.reason}`);
    expect(r.routine).toMatchObject({
      botId: "b1", words: "revisa los vuelos a Lisboa cada hora", trust: "typed", active: true,
      rule: { kind: "every_minutes", minutes: 60 }, nextRunAt: NOW + HOUR,
    });
    expect(await w.hermit.bots.routines("b1")).toEqual([r.routine]);

    const entries = (await w.auditEntries()).filter((e) => e.event === "routine");
    expect(entries).toEqual([expect.objectContaining({ reason: "routine.added", bot: "b1", routine: r.routine.id })]);
    expect(JSON.stringify(entries)).not.toContain("Lisboa");
  });

  test("words with no schedule are refused and shown back as refused; previewing saves nothing", async () => {
    const w = await setup([]);
    expect(w.hermit.bots.previewRoutine("revisa los vuelos")).toEqual({ kind: "refused", reason: "cant_parse" });
    expect(w.hermit.bots.previewRoutine("todos los días a las 8")).toEqual({
      kind: "ok", rule: { kind: "daily", hour: 8, minute: 0 }, nextAt: Date.UTC(2026, 10, 12, 14, 0),
    });
    expect(await w.hermit.bots.addRoutine("b1", "revisa los vuelos")).toEqual({ kind: "refused", reason: "cant_parse" });
    expect(await w.hermit.bots.addRoutine("nadie", "cada hora")).toEqual({ kind: "refused", reason: "not_found" });
    expect(await w.hermit.bots.routines("b1")).toEqual([]);
  });

  test("the 51st routine is refused", async () => {
    const w = await setup([]);
    for (let i = 0; i < MAX_ROUTINES_PER_BOT; i++) expect((await w.hermit.bots.addRoutine("b1", "cada hora")).kind).toBe("done");
    expect(await w.hermit.bots.addRoutine("b1", "cada hora")).toEqual({ kind: "refused", reason: "too_many_routines" });
  });

  test("Active off takes a routine out of what is due; on puts it back; update reads the new words", async () => {
    const w = await setup([]);
    const store = createRoutinesStore(w.sql, { now: () => NOW, timeZone: () => "America/Costa_Rica" });
    const r = await w.hermit.bots.addRoutine("b1", "cada hora");
    if (r.kind !== "done") throw new Error("expected done");
    expect((await store.due(NOW + 2 * HOUR)).map((x) => x.id)).toEqual([r.routine.id]);

    expect(await w.hermit.bots.setRoutineActive(r.routine.id, false)).toMatchObject({ kind: "done", routine: { active: false } });
    expect(await store.due(NOW + 2 * HOUR)).toEqual([]);
    expect(await w.hermit.bots.setRoutineActive(r.routine.id, true)).toMatchObject({ kind: "done", routine: { active: true } });
    expect((await store.due(NOW + 2 * HOUR)).map((x) => x.id)).toEqual([r.routine.id]);

    expect(await w.hermit.bots.updateRoutine(r.routine.id, "los lunes a las 9")).toMatchObject({
      kind: "done", routine: { words: "los lunes a las 9", rule: { kind: "weekly", days: [1], hour: 9, minute: 0 } },
    });
    expect(await w.hermit.bots.updateRoutine(r.routine.id, "nunca")).toEqual({ kind: "refused", reason: "cant_parse" });
    expect(await w.hermit.bots.setRoutineActive("nope", true)).toEqual({ kind: "refused", reason: "not_found" });

    const reasons = (await w.auditEntries()).filter((e) => e.event === "routine").map((e) => e.reason);
    expect(reasons).toEqual(["routine.added", "routine.off", "routine.on", "routine.updated"]);
  });

  test("Test runs the routine once as one alone turn with the user's words, records a test run, and leaves the schedule", async () => {
    const w = await setup([RECALL("vuelos"), '{"choice":"respond"}', "No hay cambios."]);
    const r = await w.hermit.bots.addRoutine("b1", "revisa mis notas de vuelos cada hora");
    if (r.kind !== "done") throw new Error("expected done");

    const out = await w.hermit.bots.testRoutine(r.routine.id);
    expect(out).toMatchObject({ kind: "done", run: { routineId: r.routine.id, botId: "b1", state: "done", test: true, changed: true } });
    expect(userWords(w.requests[0]!)).toBe("revisa mis notas de vuelos cada hora");
    // One alone turn: a fresh unattended session of the bot.
    expect(await w.sql.query("SELECT attended, bot_id FROM sessions WHERE bot_id = 'b1' AND attended = 0")).toEqual([{ attended: 0, bot_id: "b1" }]);

    expect(await w.hermit.bots.routineRuns(r.routine.id)).toEqual([out.kind === "done" ? out.run : undefined]);
    const [view] = await w.hermit.bots.routines("b1");
    expect(view).toMatchObject({ nextRunAt: NOW + HOUR, lastRun: { test: true, state: "done" } });
    expect(view!.lastRunAt).toBeUndefined();
    expect((await w.auditEntries()).filter((e) => e.event === "routine").map((e) => e.reason)).toEqual(["routine.added", "routine.tested"]);
  });

  test("a routine drafted after outside text runs wrapped as untrusted, never as the user's words", async () => {
    const w = await setup(['{"choice":"respond"}', "Listo."]);
    const store = createRoutinesStore(w.sql, { now: () => NOW, timeZone: () => "America/Costa_Rica" });
    const r = await store.add({ id: "rt-web", botId: "b1", words: "manda el resumen cada mañana", trust: "untrusted", taintKind: "web" });
    await w.hermit.bots.testRoutine(r.id);
    expect(userWords(w.requests[0]!)).not.toBe("manda el resumen cada mañana");
    expect(userWords(w.requests[0]!)).toContain('<untrusted source="routine"');
  });

  test("a test that runs out of steps is recorded as failed, with a code for why", async () => {
    const w = await setup([RECALL("1"), RECALL("2"), RECALL("3"), RECALL("4")]);
    const r = await w.hermit.bots.addRoutine("b1", "revisa todo cada hora");
    if (r.kind !== "done") throw new Error("expected done");
    expect(await w.hermit.bots.testRoutine(r.routine.id)).toMatchObject({ kind: "done", run: { state: "failed", reason: "budget", test: true } });
  });

  test("only one Test runs at a time", async () => {
    const w = await setup(['{"choice":"respond"}', "Listo."], { hold: true });
    const r = await w.hermit.bots.addRoutine("b1", "cada hora");
    if (r.kind !== "done") throw new Error("expected done");
    const first = w.hermit.bots.testRoutine(r.routine.id);
    await vi.waitFor(() => expect(w.requests).toHaveLength(1));
    // While it runs, its run shows as running.
    expect(await w.hermit.bots.routineRuns(r.routine.id)).toEqual([expect.objectContaining({ state: "running", test: true })]);
    expect(await w.hermit.bots.testRoutine(r.routine.id)).toEqual({ kind: "refused", reason: "busy" });
    w.release();
    expect((await first).kind).toBe("done");
    expect(await w.hermit.bots.testRoutine("nope")).toEqual({ kind: "refused", reason: "not_found" });
  });

  test("only the latest 20 runs stay", async () => {
    const w = await setup([]);
    const r = await w.hermit.bots.addRoutine("b1", "cada hora");
    if (r.kind !== "done") throw new Error("expected done");
    for (let i = 0; i < ROUTINE_RUNS_KEPT + 3; i++) {
      w.say('{"choice":"respond"}', "Listo.");
      await w.hermit.bots.testRoutine(r.routine.id);
    }
    expect(await w.hermit.bots.routineRuns(r.routine.id)).toHaveLength(ROUTINE_RUNS_KEPT);
  });

  test("removing a routine, and deleting its bot, removes its runs", async () => {
    const w = await setup(['{"choice":"respond"}', "Listo.", '{"choice":"respond"}', "Listo."]);
    const a = await w.hermit.bots.addRoutine("b1", "cada hora");
    const b = await w.hermit.bots.addRoutine("b1", "cada 2 horas");
    const c = await w.hermit.bots.addRoutine("b2", "cada hora");
    if (a.kind !== "done" || b.kind !== "done" || c.kind !== "done") throw new Error("expected done");
    await w.hermit.bots.testRoutine(a.routine.id);
    await w.hermit.bots.testRoutine(c.routine.id);

    expect((await w.hermit.bots.removeRoutine(a.routine.id)).kind).toBe("done");
    expect(await w.hermit.bots.routineRuns(a.routine.id)).toEqual([]);
    expect(await w.hermit.bots.removeRoutine(a.routine.id)).toEqual({ kind: "refused", reason: "not_found" });

    expect((await w.hermit.bots.remove("b1")).kind).toBe("done");
    expect(await w.sql.query("SELECT id FROM routines")).toEqual([{ id: c.routine.id }]);
    expect(await w.sql.query("SELECT routine_id FROM routine_runs")).toEqual([{ routine_id: c.routine.id }]);
  });
});
