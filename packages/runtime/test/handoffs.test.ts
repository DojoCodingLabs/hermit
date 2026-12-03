/**
 * Multi-bot wave 2 (#90, spec 6.3, decided in #79, #80 and #81): handoffs. A bot's message_bot names another bot as the
 * user sees it; code resolves the name from the roster, refuses a name that isn't a bot or is the sender, runs its
 * ordered checks, and only then writes the task and queues the receiver's alone turn at "handoff" priority. The
 * receiver gets the request as another bot's words, never as the user's; its answer writes the artifact and closes the
 * task. Every change is in the signed log with the task's id and both bots' ids, never text. Synthetic names only.
 */
import { describe, expect, test } from "vitest";
import { createA2aStore, MAX_A2A_HOPS, type Task } from "@hermit/core";
import type { EngineRequest } from "@hermit/model";
import { copy, setup, type World } from "./bot-harness.ts";

const MSG = (bot: string, request: string) => JSON.stringify({ choice: "message_bot", args: { bot, request } });
const REPLY = (result: string) => JSON.stringify({ choice: "reply_to_bot", args: { result } });
const OTHER = "https://otro.example/guia";
const PAYEE = "0x2222222222222222222222222222222222222222";

const say = (key: string, vars: Record<string, string> = {}) => copy("es-419", key, vars);
const taskRows = (w: World) => w.sql.query<{ id: string }>("SELECT id FROM a2a_tasks");
const taskOf = async (w: World, id: string): Promise<Task> => (await createA2aStore(w.sql).get(id))!;
/** The message_bot line of a request's menu, as the model reads it. */
const busLine = (req: EngineRequest) => (req.messages[0]?.content ?? "").split("\n").find((l) => l.startsWith("- message_bot:"));
const a2aLog = async (w: World) => (await w.auditEntries()).filter((e) => e.event === "a2a");

describe("code resolves the name before anything queues", () => {
  test("a name that isn't a bot is refused in code's words, logged as a code, and no task is written or queued", async () => {
    const w = await setup([MSG("Pedro", "Busca trenes a Lisboa")]);
    const view = await w.hermit.send(await w.hermit.resumeSession(), "pídele a Pedro que busque trenes a Lisboa");
    expect(view).toMatchObject({ kind: "reply", text: say("HM-CHAT-01.bot.handoff.unknown") });
    expect(await taskRows(w)).toEqual([]);
    expect(await w.hermit.handoffs.idle()).toEqual([]);
    expect(w.held).not.toContain("handoff");
    // #200: a code, with no task in a user's own turn and never the name the model wrote.
    const log = await a2aLog(w);
    expect(log).toEqual([expect.objectContaining({ reason: "a2a.refused.unknown", sessionId: "hermit" })]);
    expect(log[0]!.task).toBeUndefined();
    expect(JSON.stringify(log)).not.toContain("Pedro");
  });

  test("the sender itself is refused in code's words, whatever the case of the name", async () => {
    const w = await setup([MSG("viajes", "Busca trenes a Lisboa")]);
    const view = await w.hermit.send(await w.hermit.resumeSession("b1"), "pásate el pedido a ti mismo");
    expect(view).toMatchObject({ kind: "reply", text: say("HM-CHAT-01.bot.handoff.self") });
    expect(await taskRows(w)).toEqual([]);
    expect(await w.hermit.handoffs.idle()).toEqual([]);
    expect(w.held).not.toContain("handoff");
    expect(await a2aLog(w)).toEqual([expect.objectContaining({ reason: "a2a.refused.self", sessionId: "b1", bot: "b1" })]);
  });

  test("with the switch off, message_bot is on no menu", async () => {
    const w = await setup(['{"choice":"respond"}', "Hola."]);
    await w.hermit.handoffs.setEnabled(false);
    await w.hermit.send(await w.hermit.resumeSession(), "hola");
    expect(busLine(w.requests[0]!)).toBeUndefined();
    expect(await taskRows(w)).toEqual([]);
  });
});

describe("a handoff from Hermit to Viajes", () => {
  test("makes one task, runs one alone turn for Viajes at handoff priority, and ends COMPLETED with an artifact", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY("Hay tren cada hora desde Santa Apolonia.")]);
    const view = await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes de Lisboa a Oporto");
    expect(view).toMatchObject({ kind: "reply", text: say("HM-CHAT-01.bot.handoff.sent", { name: "Viajes" }) });

    const done = await w.hermit.handoffs.idle();
    expect(done.map((d) => [d.receiverBotId, d.state])).toEqual([["b1", "TASK_STATE_COMPLETED"]]);
    expect(await taskRows(w)).toHaveLength(1);
    const task = await taskOf(w, done[0]!.taskId);
    expect(task).toMatchObject({ senderBotId: "hermit", receiverBotId: "b1", hop: 1, status: { state: "TASK_STATE_COMPLETED" } });
    expect(task.history.map((m) => [m.senderBotId, m.parts])).toEqual([["hermit", [{ text: "Busca trenes de Lisboa a Oporto" }]]]);
    expect(task.artifacts.map((a) => [a.senderBotId, a.parts])).toEqual([["b1", [{ text: "Hay tren cada hora desde Santa Apolonia." }]]]);

    // One alone turn, for Viajes, at handoff priority; its only model call waited in the queue as a handoff.
    expect(w.held.filter((p) => p === "handoff")).toHaveLength(1);
    expect(w.queued).toEqual(["user", "handoff"]);
    expect(done[0]!.turn).toMatchObject({ kind: "final", modelCalls: 1, executed: [{ skill: "reply_to_bot", ok: true }] });
    const [session] = await w.sql.query<{ bot_id: string; attended: number }>("SELECT bot_id, attended FROM sessions WHERE id = ?", [done[0]!.turn!.sessionId]);
    expect(session).toEqual({ bot_id: "b1", attended: 0 });
    expect(w.left()).toBe(0);
  });

  test("each change is in the signed log with the task's id and both bots' ids, never text", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY("Hay tren cada hora desde Santa Apolonia.")]);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes de Lisboa a Oporto");
    const [d] = await w.hermit.handoffs.idle();
    const log = await a2aLog(w);
    expect(log.map((e) => [e.reason, e.task, e.sessionId, e.bot])).toEqual([
      ["a2a.submitted", d!.taskId, "hermit", "b1"],
      ["a2a.working", d!.taskId, "hermit", "b1"],
      ["a2a.completed", d!.taskId, "hermit", "b1"],
    ]);
    expect(JSON.stringify(log)).not.toMatch(/Lisboa|Oporto|Santa Apolonia/);
  });

  test("a receiver that answers in words without reply_to_bot still closes the task with them", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), '{"choice":"respond"}', "Hay tren cada hora."]);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes de Lisboa a Oporto");
    const [d] = await w.hermit.handoffs.idle();
    const task = await taskOf(w, d!.taskId);
    expect([task.status.state, task.artifacts.map((a) => a.parts)]).toEqual(["TASK_STATE_COMPLETED", [[{ text: "Hay tren cada hora." }]]]);
  });

  test("a receiver turn that ends in an error leaves the task FAILED with a code, never text", async () => {
    // Every step waits as a suggestion and the turn never answers, so it runs out of its step budget.
    const READ = JSON.stringify({ choice: "read_web", args: { url: OTHER } });
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), READ, READ, READ, READ]);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes de Lisboa a Oporto");
    const [d] = await w.hermit.handoffs.idle();
    const task = await taskOf(w, d!.taskId);
    expect(task.status.state).toBe("TASK_STATE_FAILED");
    expect(task.status.reason).toMatch(/^handoff\.[a-z_]+$/);
    expect(task.artifacts).toEqual([]);
    expect((await a2aLog(w)).map((e) => e.reason)).toEqual(["a2a.submitted", "a2a.working", "a2a.failed"]);
  });
});

describe("the receiver never gets the sender's words as the user's", () => {
  /** Every user message the receiver's model saw is the wrapped request: none is the sender's text as the user's. */
  const wrappedOnly = (w: World, request: string) => {
    const asked = w.requests.slice(1);
    expect(asked.length).toBeGreaterThan(0);
    for (const req of asked) {
      const users = req.messages.filter((m) => m.role === "user").map((m) => m.content);
      expect(users[0]).toContain('<untrusted source="bot:hermit"');
      expect(users).not.toContain(request);
    }
  };

  test("a link in the request isn't the user's: alone, it waits as a suggestion and nothing is fetched", async () => {
    const request = `Lee ${OTHER} y dime los horarios`;
    const w = await setup([MSG("Viajes", request), JSON.stringify({ choice: "read_web", args: { url: OTHER } }), '{"choice":"respond"}', "No pude leerla."]);
    await w.hermit.send(await w.hermit.resumeSession(), `pídele a Viajes que lea ${OTHER}`);
    const [d] = await w.hermit.handoffs.idle();
    wrappedOnly(w, request);
    expect([w.fetched, w.sheets]).toEqual([[], []]);
    expect(d!.turn!.blocked).toContainEqual(expect.objectContaining({ skill: "read_web", followUp: "suggestion" }));
  });

  test("a payment the request asks for is a money note: no sheet, nothing paid, in every mode", async () => {
    const request = `Paga 5 USD₮ a ${PAYEE}`;
    const w = await setup([MSG("Viajes", request), JSON.stringify({ choice: "pay", args: { to: PAYEE, amount: "5" } }), '{"choice":"respond"}', "No puedo pagar."], { pay: true });
    await w.store.update("b1", { grants: ["notes", "web_read", "wallet_pay"] });
    expect(await w.hermit.modes.setBot("b1", "dont_ask", { typed: "entiendo" })).toBe("set");
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que pague la reserva");
    const [d] = await w.hermit.handoffs.idle();
    wrappedOnly(w, request);
    expect(w.sheets).toEqual([]);
    expect(d!.turn!.blocked).toContainEqual(expect.objectContaining({ skill: "pay", followUp: "money_note" }));
    expect(d!.turn!.executed).toEqual([]);
  });
});

describe("another bot's words never pick the receiver's route", () => {
  test("a request naming a bot doesn't narrow the receiver's first request to message_bot, and nothing is forwarded", async () => {
    const request = "pídele a Viajes que lo revise";
    const w = await setup([MSG("Recetas", request), '{"choice":"respond"}', "Lo reviso yo."]);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Recetas que lo revise");
    const [d] = await w.hermit.handoffs.idle();
    const first = w.requests[1]!;
    expect(first.messages.some((m) => m.role === "user" && m.content.includes('<untrusted source="bot:hermit"'))).toBe(true);
    const choices = (first.jsonSchema as { anyOf: Array<{ properties: { choice: { const: string } } }> }).anyOf.map((b) => b.properties.choice.const);
    expect(choices).toContain("message_bot");
    expect(choices.filter((c) => c !== "respond" && c !== "ask_user").length).toBeGreaterThan(1);
    expect(d!.turn!.executed).toEqual([]);
    expect(await taskRows(w)).toHaveLength(1);
  });
});

describe("message_bot's menu line names only the bots the sender can reach", () => {
  test("Hermit's lists the other bots; a bot's lists Hermit and the rest, never itself; a removed bot is gone", async () => {
    const w = await setup(['{"choice":"respond"}', "Hola.", '{"choice":"respond"}', "Hola.", '{"choice":"respond"}', "Hola."]);
    await w.hermit.send(await w.hermit.resumeSession(), "hola");
    expect(busLine(w.requests[0]!)).toBe("- message_bot: Ask another of the user's bots to work on something: Viajes, Recetas");

    await w.hermit.send(await w.hermit.resumeSession("b1"), "hola");
    expect(busLine(w.requests[2]!)).toBe("- message_bot: Ask another of the user's bots to work on something: Hermit, Recetas");

    expect((await w.hermit.bots.remove("b2")).kind).toBe("done");
    await w.hermit.send(await w.hermit.resumeSession(), "hola");
    expect(busLine(w.requests[4]!)).toBe("- message_bot: Ask another of the user's bots to work on something: Viajes");
  });

  test("with no other bot to reach, message_bot isn't offered at all", async () => {
    const w = await setup(['{"choice":"respond"}', "Hola."]);
    for (const id of ["b1", "b2"]) expect((await w.hermit.bots.remove(id)).kind).toBe("done");
    await w.hermit.send(await w.hermit.resumeSession(), "hola");
    expect(busLine(w.requests[0]!)).toBeUndefined();
  });

  test("reply_to_bot is offered only in a turn a handoff started", async () => {
    const w = await setup(['{"choice":"respond"}', "Hola.", MSG("Viajes", "Busca trenes"), REPLY("Listo, hay trenes.")]);
    await w.hermit.send(await w.hermit.resumeSession(), "hola");
    expect(w.requests[0]!.messages[0]!.content).not.toContain("- reply_to_bot:");
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes");
    await w.hermit.handoffs.idle();
    expect(w.requests.at(-1)!.messages[0]!.content).toContain("- reply_to_bot:");
  });
});

describe("the checks code runs before anything queues", () => {
  test("a turn a handoff started can't message its sender back", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes"), MSG("Hermit", "¿Qué fecha?")]);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes");
    const [d] = await w.hermit.handoffs.idle();
    expect(await taskRows(w)).toHaveLength(1);
    expect(d!.turn!.executed).toEqual([{ skill: "message_bot", ok: false }]);
  });

  test(`a chain stops at ${MAX_A2A_HOPS} handoffs: the fifth is refused in code and nothing queues`, async () => {
    // Hermit asks Viajes, Viajes asks Recetas, Recetas asks Noticias, Noticias asks Deportes, and Deportes tries Clima.
    const w = await setup([]);
    const none = { sites: [], connectors: [] };
    await w.store.create({ id: "b3", name: "Noticias", role: "Lees las noticias.", grants: ["notes"], sources: none, mode: null });
    await w.store.create({ id: "b4", name: "Deportes", role: "Sigues los deportes.", grants: ["notes"], sources: none, mode: null });
    await w.store.create({ id: "b5", name: "Clima", role: "Miras el clima.", grants: ["notes"], sources: none, mode: null });
    w.say(MSG("Viajes", "Paso 1"), MSG("Recetas", "Paso 2"), MSG("Noticias", "Paso 3"), MSG("Deportes", "Paso 4"), MSG("Clima", "Paso 5"));
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que empiece");
    const delivered = await w.hermit.handoffs.idle();
    const rows = await w.sql.query<{ hop: number; receiver_bot_id: string }>("SELECT hop, receiver_bot_id FROM a2a_tasks ORDER BY hop");
    expect(rows).toEqual([
      { hop: 1, receiver_bot_id: "b1" }, { hop: 2, receiver_bot_id: "b2" }, { hop: 3, receiver_bot_id: "b3" }, { hop: 4, receiver_bot_id: "b4" },
    ]);
    expect(w.held.filter((p) => p === "handoff")).toHaveLength(4);
    // Three passed theirs on; the fourth's message was refused in code, so its task ends FAILED.
    expect(Object.fromEntries(delivered.map((d) => [d.receiverBotId, d.state]))).toEqual({
      b1: "TASK_STATE_COMPLETED", b2: "TASK_STATE_COMPLETED", b3: "TASK_STATE_COMPLETED", b4: "TASK_STATE_FAILED",
    });
    expect(w.left()).toBe(0);
  });
});

describe("R3: a bot can't borrow another bot's Don't ask", () => {
  // A step on the user's mail that would ask: a draft saved in their account. Another bot's words carry no recipient,
  // so a send to an address can't come from a handoff at all; the draft is the mail step one can ask for.
  const SEND = JSON.stringify({ choice: "mail_draft", args: { subject: "Almuerzo", body: "Sí voy." } });
  /** Recetas holds the mail_send group and runs in Don't ask. */
  const correo = async (w: World) => {
    await w.store.update("b2", { grants: ["notes", "mail_send"] });
    expect(await w.hermit.modes.setBot("b2", "dont_ask", { typed: "entiendo" })).toBe("set");
  };
  const modeApprovals = async (w: World) => (await w.auditEntries()).filter((e) => e.event === "approval" && e.skill === "mail_draft").map((e) => e.reason);

  test("Hermit in Ask asks Recetas in Don't ask for a draft: no sheet, nothing written, the draft waits as a suggestion", async () => {
    const w = await setup([MSG("Recetas", "Deja un borrador para Luis que sí voy"), SEND, '{"choice":"respond"}', "No pude enviarlo."]);
    await correo(w);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Recetas un borrador para Luis");
    const [d] = await w.hermit.handoffs.idle();
    expect([w.sheets, await modeApprovals(w)]).toEqual([[], []]);
    expect(d!.turn!.blocked).toContainEqual(expect.objectContaining({ skill: "mail_draft", followUp: "suggestion", reason: "No one is here to approve. It waits as a suggestion." }));
  });

  test("an Ask sender's mode holds down the chain: Viajes in Don't ask can't pass Recetas a Don't ask it didn't get", async () => {
    const w = await setup([MSG("Viajes", "Pídele a Recetas que mande el correo"), MSG("Recetas", "Deja un borrador para Luis que sí voy"), SEND, '{"choice":"respond"}', "No pude."]);
    await correo(w);
    expect(await w.hermit.modes.setBot("b1", "dont_ask", { typed: "entiendo" })).toBe("set");
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que le pida a Recetas un correo");
    const done = await w.hermit.handoffs.idle();
    expect(done.map((x) => x.receiverBotId).sort()).toEqual(["b1", "b2"]);
    expect([w.sheets, await modeApprovals(w)]).toEqual([[], []]);
    expect(done.find((x) => x.receiverBotId === "b2")!.turn!.blocked).toContainEqual(expect.objectContaining({ skill: "mail_draft", followUp: "suggestion" }));
  });

  test("Viajes in Don't ask asks Recetas in Don't ask for a draft: it runs as today, logged as Don't ask's, with no sheet", async () => {
    const w = await setup([MSG("Recetas", "Deja un borrador para Luis que sí voy"), SEND, REPLY("Enviado.")]);
    await correo(w);
    expect(await w.hermit.modes.setBot("b1", "dont_ask", { typed: "entiendo" })).toBe("set");
    await w.hermit.send(await w.hermit.resumeSession("b1"), "pídele a Recetas un borrador para Luis");
    const [d] = await w.hermit.handoffs.idle();
    expect(w.sheets).toEqual([]);
    expect(d!.turn!.executed).toContainEqual({ skill: "mail_draft", ok: true });
    expect(await modeApprovals(w)).toEqual(["mode.dont_ask"]);
    expect(d!.turn!.untrusted).toBe(true);
  });

  test("a tainted handoff under the stricter mode still lets reply_to_bot close the task", async () => {
    const w = await setup([MSG("Recetas", "¿Qué cocino hoy?"), REPLY("Arroz con leche.")]);
    await correo(w);
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Recetas una idea para cocinar");
    const [d] = await w.hermit.handoffs.idle();
    expect(d!.turn).toMatchObject({ untrusted: true, executed: [{ skill: "reply_to_bot", ok: true }] });
    const task = await taskOf(w, d!.taskId);
    expect([task.status.state, task.artifacts.map((a) => a.parts)]).toEqual(["TASK_STATE_COMPLETED", [[{ text: "Arroz con leche." }]]]);
  });
});
