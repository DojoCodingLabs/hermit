/**
 * #91 (spec 6.5, decided in #81): the loop guards and the switch that turns handoffs off. Each guard is code, never the
 * model's judgment, and runs before anything queues: one reply per message, the hop cap of 4 per chain, the daily
 * budget of 24 handoff turns per bot, silence over noise, and "Bots can message each other". Every refusal is a code in
 * code's words, logged by the task's id. A user's own turn is never refused by any of them. Synthetic names only.
 */
import { describe, expect, test, vi } from "vitest";
import { createA2aStore, createBotDays, HANDOFF_TURNS_PER_DAY, MAX_A2A_HOPS, type Task } from "@hermit/core";
import type { EngineRequest } from "@hermit/model";
import { copy, NOW, setup, type World } from "./bot-harness.ts";

const MSG = (bot: string, request: string) => JSON.stringify({ choice: "message_bot", args: { bot, request } });
const REPLY = (result: string) => JSON.stringify({ choice: "reply_to_bot", args: { result } });
const HOUR = 3_600_000;
/** NOW is 18:00 in Costa Rica: seven hours later is 1:00 the next local day. */
const NEXT_DAY = NOW + 7 * HOUR;

const say = (key: string, vars: Record<string, string> = {}) => copy("es-419", key, vars);
const tasks = (w: World) => w.sql.query<{ id: string; hop: number; sender_bot_id: string; receiver_bot_id: string; state: string }>(
  "SELECT id, hop, sender_bot_id, receiver_bot_id, state FROM a2a_tasks ORDER BY hop, created_at",
);
const taskOf = async (w: World, id: string): Promise<Task> => (await createA2aStore(w.sql).get(id))!;
const a2aLog = async (w: World) => (await w.auditEntries()).filter((e) => e.event === "a2a");
const busLine = (req: EngineRequest) => (req.messages[0]?.content ?? "").split("\n").find((l) => l.startsWith("- message_bot:"));
/** The words code wrote last in a bot's chat (its latest attended session). */
const lastLine = async (w: World, botId: string) => {
  const id = await w.sessions.latest(botId);
  return id ? (await w.hermit.transcript(id)).entries.at(-1) : undefined;
};
const days = (w: World) => createBotDays(w.sql, { now: () => w.now, timeZone: () => "America/Costa_Rica" });
/** Viajes already took its 24 handoff turns today. */
const spendBudget = async (w: World, botId = "b1") => {
  for (let i = 0; i < HANDOFF_TURNS_PER_DAY; i++) await days(w).countHandoff(botId);
};

describe("one reply per message", () => {
  test("a reply that tries to hand off back to its sender is refused in code's words, logged by the task's id, and queues nothing", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes"), MSG("Hermit", "¿Qué fecha?")]);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes");
    const [d] = await w.hermit.handoffs.idle();
    expect(await tasks(w)).toHaveLength(1);
    expect(w.held.filter((p) => p === "handoff")).toHaveLength(1);
    expect(d!.turn).toMatchObject({ executed: [{ skill: "message_bot", ok: false }], text: say("HM-BOT-02.handoff.noReplyBack", { name: "Viajes" }) });
    expect((await a2aLog(w)).filter((e) => e.reason?.startsWith("a2a.refused"))).toEqual([
      expect.objectContaining({ reason: "a2a.refused.one_reply", task: d!.taskId, sessionId: "b1", bot: "hermit" }),
    ]);
  });

  test("#200: a handed-off turn that messages itself is refused, logged by the task's id, and the task fails", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes"), MSG("Viajes", "ok")]);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes");
    const [d] = await w.hermit.handoffs.idle();
    expect(d!.state).toBe("TASK_STATE_FAILED");
    expect((await a2aLog(w)).filter((e) => e.reason?.startsWith("a2a.refused"))).toEqual([
      expect.objectContaining({ reason: "a2a.refused.self", task: d!.taskId, sessionId: "b1", bot: "b1" }),
    ]);
  });

  test("#200: a handed-off turn that names no bot is refused, logged by the task's id with no target and no name", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes"), MSG("Pedro", "Busca trenes")]);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes");
    const [d] = await w.hermit.handoffs.idle();
    expect(d!.state).toBe("TASK_STATE_FAILED");
    const refused = (await a2aLog(w)).filter((e) => e.reason?.startsWith("a2a.refused"));
    expect(refused).toEqual([expect.objectContaining({ reason: "a2a.refused.unknown", task: d!.taskId, sessionId: "b1" })]);
    expect(refused[0]!.bot).toBeUndefined();
    expect(JSON.stringify(refused)).not.toContain("Pedro");
  });

  test("two bots scripted to keep handing work to each other stop at the first answer back", async () => {
    const w = await setup([MSG("Recetas", "¿Qué cocino?"), MSG("Viajes", "¿Y tú qué opinas?"), MSG("Viajes", "¿Y tú?"), MSG("Viajes", "¿Y?")]);
    await w.hermit.send(await w.hermit.resumeSession("b1"), "pregúntale a Recetas qué cocino");
    await w.hermit.handoffs.idle();
    expect((await tasks(w)).map((t) => [t.sender_bot_id, t.receiver_bot_id])).toEqual([["b1", "b2"]]);
  });
});

describe(`the hop cap: a chain stops at ${MAX_A2A_HOPS} handoffs`, () => {
  test("three bots handing work around in a loop stop at 4; the fifth is refused with a note in Hermit's chat", async () => {
    // Hermit asks Viajes, Viajes asks Recetas, Recetas asks Hermit, Hermit asks Viajes, and Viajes tries Recetas again.
    const w = await setup([
      MSG("Viajes", "Paso 1"), MSG("Recetas", "Paso 2"), MSG("Hermit", "Paso 3"), MSG("Viajes", "Paso 4"), MSG("Recetas", "Paso 5"),
      MSG("Recetas", "Paso 6"), MSG("Recetas", "Paso 7"),
    ]);
    const chat = await w.hermit.resumeSession();
    await w.hermit.send(chat, "pídele a Viajes que empiece");
    const done = await w.hermit.handoffs.idle();
    const rows = await tasks(w);
    expect(rows.map((t) => [t.hop, t.receiver_bot_id])).toEqual([[1, "b1"], [2, "b2"], [3, "hermit"], [4, "b1"]]);
    expect(w.held.filter((p) => p === "handoff")).toHaveLength(MAX_A2A_HOPS);
    const fourth = done.find((x) => x.taskId === rows[3]!.id)!;
    expect(fourth.turn).toMatchObject({ executed: [{ skill: "message_bot", ok: false }] });

    // The note goes to the coordinator, in code's words, and the refusal is logged by the task's id.
    const note = say("HM-BOT-02.handoff.hopCap", { name: "Viajes", count: String(MAX_A2A_HOPS) });
    expect(await lastLine(w, "hermit")).toEqual({ kind: "reply", text: note });
    expect((await a2aLog(w)).filter((e) => e.reason?.startsWith("a2a.refused"))).toEqual([
      expect.objectContaining({ reason: "a2a.refused.hop_cap", task: rows[3]!.id }),
    ]);
  });
});

describe("the daily budget", () => {
  test(`once a bot took its ${HANDOFF_TURNS_PER_DAY} handoff turns today, the next handoff waits with a line in its chat; the next day it runs`, async () => {
    const w = await setup([MSG("Viajes", "Busca trenes"), REPLY("Hay tren cada hora desde Santa Apolonia.")]);
    await spendBudget(w);
    const view = await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes");
    expect(view).toMatchObject({ kind: "reply", text: say("HM-CHAT-01.bot.handoff.sent", { name: "Viajes" }) });

    const [waiting] = await w.hermit.handoffs.idle();
    expect(waiting).toMatchObject({ receiverBotId: "b1", state: "TASK_STATE_SUBMITTED", waiting: true });
    expect(waiting!.turn).toBeUndefined();
    expect(w.held).not.toContain("handoff");
    expect(await lastLine(w, "b1")).toEqual({ kind: "reply", text: say("HM-BOT-02.handoff.budget", { name: "Viajes", count: String(HANDOFF_TURNS_PER_DAY) }) });
    expect((await a2aLog(w)).map((e) => [e.reason, e.task])).toEqual([["a2a.submitted", waiting!.taskId], ["a2a.waiting", waiting!.taskId]]);

    // Still the same day: waking changes nothing.
    await w.hermit.handoffs.wake();
    expect(await w.hermit.handoffs.idle()).toEqual([]);

    w.now = NEXT_DAY;
    await w.hermit.handoffs.wake();
    const [ran] = await w.hermit.handoffs.idle();
    expect(ran).toMatchObject({ taskId: waiting!.taskId, state: "TASK_STATE_COMPLETED" });
    expect((await taskOf(w, ran!.taskId)).artifacts.map((a) => a.parts)).toEqual([[{ text: "Hay tren cada hora desde Santa Apolonia." }]]);
    expect(await days(w).handoffTurns("b1")).toBe(1);
  });

  test("the user's Run in that bot's chat lifts the budget now, and the turn still runs alone", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes"), REPLY("Hay tren.")]);
    await spendBudget(w);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes");
    await w.hermit.handoffs.idle();
    await w.hermit.handoffs.run("b1");
    const [ran] = await w.hermit.handoffs.idle();
    expect(ran).toMatchObject({ receiverBotId: "b1", state: "TASK_STATE_COMPLETED" });
    expect(w.sheets).toEqual([]);
    const [session] = await w.sql.query<{ attended: number }>("SELECT attended FROM sessions WHERE id = ?", [ran!.turn!.sessionId]);
    expect(session).toEqual({ attended: 0 });
  });

  test("a second waiting task doesn't write the line again", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes"), MSG("Viajes", "Busca hoteles")]);
    await spendBudget(w);
    const chat = await w.hermit.resumeSession();
    await w.hermit.send(chat, "pídele a Viajes que busque trenes");
    await w.hermit.handoffs.idle();
    await w.hermit.send(chat, "pídele a Viajes que busque hoteles");
    await w.hermit.handoffs.idle();
    const id = (await w.sessions.latest("b1"))!;
    const budget = say("HM-BOT-02.handoff.budget", { name: "Viajes", count: String(HANDOFF_TURNS_PER_DAY) });
    expect((await w.hermit.transcript(id)).entries.filter((e) => e.text === budget)).toHaveLength(1);
  });

  test("two deliveries at once at 23 of 24: exactly one runs, the other waits (#186 review)", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes"), MSG("Viajes", "Busca hoteles"), REPLY("Hay tren."), REPLY("Hay hotel.")]);
    const chat = await w.hermit.resumeSession();
    // Two tasks wait past today's budget, then wake together the next day with one slot left.
    for (let i = 0; i < HANDOFF_TURNS_PER_DAY; i++) await days(w).countHandoff("b1");
    await w.hermit.send(chat, "pídele a Viajes que busque trenes");
    await w.hermit.send(chat, "pídele a Viajes que busque hoteles");
    expect((await w.hermit.handoffs.idle()).map((d) => d.waiting)).toEqual([true, true]);
    w.now = NEXT_DAY;
    for (let i = 0; i < HANDOFF_TURNS_PER_DAY - 1; i++) await days(w).countHandoff("b1");
    await w.hermit.handoffs.wake();
    const done = await w.hermit.handoffs.idle();
    expect(done.map((d) => d.state).sort()).toEqual(["TASK_STATE_COMPLETED", "TASK_STATE_SUBMITTED"]);
    expect(w.held.filter((p) => p === "handoff")).toHaveLength(1);
    expect(await days(w).handoffTurns("b1")).toBe(HANDOFF_TURNS_PER_DAY);
  });

  test("routine runs don't count toward the budget", async () => {
    const w = await setup(['{"choice":"respond"}', "Sin novedades."]);
    await w.hermit.runAlone("b1", { kind: "routine", routineId: "rt-1", instruction: "Revisa los trenes", trusted: true });
    expect(await days(w).handoffTurns("b1")).toBe(0);
  });
});

describe("silence over noise", () => {
  test.each([".", "ok"])("a reply_to_bot of %j closes the task COMPLETED with no message and no card", async (text) => {
    const w = await setup([MSG("Viajes", "Revisa si el tren de Oporto sale a tiempo"), REPLY(text)]);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que revise el tren de Oporto");
    const [d] = await w.hermit.handoffs.idle();
    const task = await taskOf(w, d!.taskId);
    expect([task.status.state, task.status.reason, task.artifacts]).toEqual(["TASK_STATE_COMPLETED", "handoff.silent", []]);
    // No result card; the chain's folded line (#93) is the only trace, as for any handoff.
    expect(await w.sql.query("SELECT id FROM bot_cards WHERE kind <> 'handoff_fold'")).toEqual([]);
  });

  test("final words that say nothing close it the same way", async () => {
    const w = await setup([MSG("Viajes", "Revisa si el tren de Oporto sale a tiempo"), '{"choice":"respond"}', "Ok 👍"]);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que revise el tren de Oporto");
    const [d] = await w.hermit.handoffs.idle();
    const task = await taskOf(w, d!.taskId);
    expect([task.status.state, task.status.reason, task.artifacts]).toEqual(["TASK_STATE_COMPLETED", "handoff.silent", []]);
  });

  test("a real one-line answer still posts", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes"), REPLY("Hay tren cada hora.")]);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes");
    const [d] = await w.hermit.handoffs.idle();
    const task = await taskOf(w, d!.taskId);
    expect([task.status.state, task.status.reason, task.artifacts.map((a) => a.parts)]).toEqual(["TASK_STATE_COMPLETED", "handoff.answered", [[{ text: "Hay tren cada hora." }]]]);
  });
});

describe("the switch: Bots can message each other", () => {
  test("is on by default; turning it off or on is a code in the signed log, and only setEnabled writes it", async () => {
    const w = await setup([]);
    expect(await w.hermit.handoffs.enabled()).toBe(true);
    await w.hermit.handoffs.setEnabled(false);
    expect(await w.hermit.handoffs.enabled()).toBe(false);
    await w.hermit.handoffs.setEnabled(true);
    expect(await w.hermit.handoffs.enabled()).toBe(true);
    const log = (await w.auditEntries()).filter((e) => e.event === "bot" && e.reason?.startsWith("messaging."));
    expect(log.map((e) => [e.reason, e.sessionId, e.bot])).toEqual([["messaging.off", "user", undefined], ["messaging.on", "user", undefined]]);
    await expect(w.hermit.settings.set("bots.messaging", "0")).rejects.toThrow();
    expect(await w.hermit.handoffs.enabled()).toBe(true);
  });

  test("off, message_bot is on no bot's menu", async () => {
    const w = await setup(['{"choice":"respond"}', "Hola.", '{"choice":"respond"}', "Hola."]);
    await w.hermit.handoffs.setEnabled(false);
    await w.hermit.send(await w.hermit.resumeSession(), "hola");
    await w.hermit.send(await w.hermit.resumeSession("b1"), "hola");
    expect(w.requests.map(busLine)).toEqual([undefined, undefined, undefined, undefined]);
  });

  test("#201: off, words that hand work to a bot on the roster get HM-BOT-02.handoff.off from code, in the user's language, and nothing runs", async () => {
    const w = await setup([]);
    await w.hermit.handoffs.setEnabled(false);
    expect(await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque hoteles en Lima")).toMatchObject({ kind: "reply", text: say("HM-BOT-02.handoff.off") });
    expect(await w.hermit.send(await w.hermit.resumeSession("b1"), "ask Recetas to plan dinner for Saturday")).toMatchObject({ kind: "reply", text: copy("en", "HM-BOT-02.handoff.off") });
    expect(await w.hermit.send(await w.hermit.resumeSession("b2"), "dile a Hermit que me recuerde comprar pan")).toMatchObject({ kind: "reply", text: say("HM-BOT-02.handoff.off") });
    expect(w.requests).toEqual([]);
    expect(await tasks(w)).toEqual([]);
  });

  test("#201: off, a name that isn't a bot routes as before, to the model", async () => {
    const w = await setup(['{"choice":"respond"}', "Claro."]);
    await w.hermit.handoffs.setEnabled(false);
    expect(await w.hermit.send(await w.hermit.resumeSession("b1"), "pídele a Ana que traiga el mapa")).toMatchObject({ kind: "reply", text: "Claro." });
    expect(w.requests.length).toBeGreaterThan(0);
  });

  test("a call that still comes, from a turn that started while it was on, is refused with HM-BOT-02.handoff.off", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes")], { hold: true });
    const sent = w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes");
    await vi.waitFor(() => expect(w.requests).toHaveLength(1));
    await w.hermit.handoffs.setEnabled(false);
    w.release();
    expect(await sent).toMatchObject({ kind: "reply", text: say("HM-BOT-02.handoff.off") });
    expect(await tasks(w)).toEqual([]);
    expect(await w.hermit.handoffs.idle()).toEqual([]);
  });

  test("turned off with a task waiting, the task ends CANCELED with a line in the receiver's chat", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes")]);
    await spendBudget(w);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes");
    const [waiting] = await w.hermit.handoffs.idle();
    await w.hermit.handoffs.setEnabled(false);
    const task = await taskOf(w, waiting!.taskId);
    expect([task.status.state, task.status.reason]).toEqual(["TASK_STATE_CANCELED", "handoff.off"]);
    expect(await lastLine(w, "b1")).toEqual({ kind: "reply", text: say("HM-BOT-02.handoff.off") });
    expect((await a2aLog(w)).at(-1)).toMatchObject({ reason: "a2a.canceled", task: waiting!.taskId });

    // Back on the next day, nothing that was canceled runs.
    await w.hermit.handoffs.setEnabled(true);
    w.now = NEXT_DAY;
    await w.hermit.handoffs.wake();
    expect(await w.hermit.handoffs.idle()).toEqual([]);
  });
});

describe("a user's own turn is never refused by any guard", () => {
  test("with Viajes out of budget and the switch off, the user still talks to Viajes and to Hermit", async () => {
    const w = await setup(['{"choice":"respond"}', "Hola, soy Viajes.", '{"choice":"respond"}', "Hola, soy Hermit."]);
    await spendBudget(w);
    await w.hermit.handoffs.setEnabled(false);
    expect(await w.hermit.send(await w.hermit.resumeSession("b1"), "hola")).toMatchObject({ kind: "reply", text: "Hola, soy Viajes." });
    expect(await w.hermit.send(await w.hermit.resumeSession(), "hola")).toMatchObject({ kind: "reply", text: "Hola, soy Hermit." });
  });

  test("a user's message_bot from Hermit's chat starts a new chain, whatever the hops of earlier ones", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes"), REPLY("Hay tren."), MSG("Viajes", "Busca hoteles"), REPLY("Hay hotel.")]);
    const chat = await w.hermit.resumeSession();
    await w.hermit.send(chat, "pídele a Viajes que busque trenes");
    await w.hermit.handoffs.idle();
    await w.hermit.send(chat, "pídele a Viajes que busque hoteles");
    await w.hermit.handoffs.idle();
    expect((await tasks(w)).map((t) => [t.hop, t.state])).toEqual([[1, "TASK_STATE_COMPLETED"], [1, "TASK_STATE_COMPLETED"]]);
  });
});
