/**
 * #94 (spec 6.4, decided in #82 and #79 point 3): a bot's results reach other chats as cards code writes, and chats stay
 * clean.
 * - A result card is a `bot_cards` row of kind `result`, written when the handoff ends, holding code's values only: the
 *   task, the bot that answered, the status, a count and the time. Never the bot's words. A task passed on to another
 *   bot leaves no card: that bot's task is the result.
 * - A routine's run leaves no result card: a blocked step already left its own card, and a run that "changed" something
 *   isn't a finding.
 * - Hermit reads a result only when the user asks, in an answer-only turn: no skills at all, none of the alone-mode
 *   allowances, none of the reading bot's notes, the result wrapped as that bot's words (the `bot` taint kind). The chat
 *   keeps only code's line, and the card closes.
 * Synthetic names only.
 */
import { describe, expect, test } from "vitest";
import { copy, menuIn, NOW, setup, type World } from "./bot-harness.ts";

const MSG = (bot: string, request: string) => JSON.stringify({ choice: "message_bot", args: { bot, request } });
const REPLY = (result: string) => JSON.stringify({ choice: "reply_to_bot", args: { result } });
const RESULT = "Hay tren cada hora desde Santa Apolonia.";
const ANSWER = "Viajes encontró un tren cada hora desde Santa Apolonia.";
/** The reading turn's two steps: it picks to answer, then words the answer. */
const ANSWERS = ['{"choice":"respond"}', ANSWER];
const PAYEE = "0x2222222222222222222222222222222222222222";
const PAY = JSON.stringify({ choice: "pay", args: { to: PAYEE, amount: "5" } });
// NOW is 18:00 on 2026-11-11 in Costa Rica, the world's time zone.
const LINE = copy("es-419", "HM-CHAT-01.result.readLine", { name: "Viajes", time: "18:00" });

/** The cage's decision on pay in a session, from the signed log: "ask" is the code-written sheet with the Keystore signature. */
const payDecisions = async (w: World, sessionId: string) =>
  (await w.auditEntries()).filter((e) => e.sessionId === sessionId && e.skill === "pay" && e.event === "policy_decided").map((e) => e.decision);

/** The result cards; a chain's folded lines (#93) are rows of their own. */
const rows = (w: World) =>
  w.sql.query<{ id: string; bot_id: string; session_id: string; kind: string; fields: string; status: string }>(
    "SELECT id, bot_id, session_id, kind, fields, status FROM bot_cards WHERE kind <> 'handoff_fold' ORDER BY created_at, rowid",
  );

/** Hermit asks Viajes for trains and Viajes ends the task. Returns Hermit's chat, the task and Hermit's result card. */
async function handedOff(w: World): Promise<{ session: string; taskId: string; card: string }> {
  const session = await w.hermit.resumeSession();
  await w.hermit.send(session, "pídele a Viajes que busque trenes de Lisboa a Oporto");
  const [d] = await w.hermit.handoffs.idle();
  const [card] = (await w.hermit.cards.list("hermit")).filter((c) => c.kind === "result");
  return { session, taskId: d!.taskId, card: card?.id ?? "" };
}

describe("a result card", () => {
  test("is a bot_cards row of kind result, written when the handoff ends, with code's values and none of the bot's words", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY(RESULT)]);
    const { session, taskId, card } = await handedOff(w);
    const [row, ...more] = await rows(w);
    expect(more).toEqual([]);
    expect(row).toMatchObject({ id: card, bot_id: "hermit", session_id: session, kind: "result", status: "open" });
    expect(JSON.parse(row!.fields)).toEqual({ source: "handoff", taskId, fromBotId: "b1", status: "done", count: 1, at: NOW });
    expect(row!.fields).not.toMatch(/Santa Apolonia|Lisboa/);
    // The chat's view: code's facts, the answering bot's name from the roster.
    expect(await w.hermit.cards.list("hermit")).toEqual([
      { id: card, botId: "hermit", kind: "result", fromBotId: "b1", name: "Viajes", status: "done", count: 1, at: NOW, readable: true, createdAt: NOW },
    ]);
    // Never a chat turn, and the receiver's own chat doesn't get the sender's card.
    expect(JSON.stringify(await w.sessions.history(session))).not.toContain("Santa Apolonia");
    expect(await w.hermit.cards.list("b1")).toEqual([]);
  });

  test("a final answer without reply_to_bot is a result card too", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), '{"choice":"respond"}', RESULT]);
    const { taskId } = await handedOff(w);
    const [row] = await rows(w);
    expect(JSON.parse(row!.fields)).toEqual({ source: "handoff", taskId, fromBotId: "b1", status: "done", count: 1, at: NOW });
  });

  test("a handoff that failed is a card that says so in code's status, with nothing to read", async () => {
    const READ = JSON.stringify({ choice: "read_web", args: { url: "https://otro.example/guia" } });
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), READ, READ, READ, READ]);
    const { session, taskId, card } = await handedOff(w);
    expect(await w.hermit.cards.list("hermit")).toMatchObject([{ id: card, kind: "result", fromBotId: "b1", status: "failed", count: 0, readable: false }]);
    const results = (await rows(w)).filter((r) => r.kind === "result");
    expect(results.map((r) => JSON.parse(r.fields))).toEqual([{ source: "handoff", taskId, fromBotId: "b1", status: "failed", count: 0, at: NOW }]);
    const before = (await w.sessions.history(session)).length;
    expect(await w.hermit.cards.read(card, session)).toEqual({ kind: "refused", reason: "not_readable" });
    expect((await w.sessions.history(session)).length).toBe(before);
  });

  test("a task passed on to another bot leaves no card; the bot that passed it gets the answer's card", async () => {
    const w = await setup([MSG("Viajes", "Busca recetas para el viaje"), MSG("Recetas", "Busca recetas para el viaje"), REPLY("Arroz con leche.")]);
    const session = await w.hermit.resumeSession();
    await w.hermit.send(session, "pídele a Viajes que busque recetas para el viaje");
    await w.hermit.handoffs.idle();
    await w.hermit.handoffs.idle();
    expect(await w.hermit.cards.list("hermit")).toEqual([]);
    expect(await w.hermit.cards.list("b1")).toMatchObject([{ kind: "result", fromBotId: "b2", status: "done", count: 1 }]);
    expect((await rows(w)).map((r) => [r.bot_id, r.kind])).toEqual([["b1", "result"]]);
  });

  test("a routine's run leaves no result card: a step it couldn't do alone is only its own suggestion card", async () => {
    const ANA_REPLY = JSON.stringify({ choice: "reply_message", args: { conversationId: "whatsapp:ana", text: "Sí voy" } });
    const w = await setup([ANA_REPLY]);
    const made = await w.hermit.bots.create({ name: "Respuestas", role: "Respondes mensajes.", grants: ["messages_read", "messages_reply"], sources: { sites: [], connectors: [] }, mode: null });
    if (made.kind !== "done") throw new Error("not made");
    const out = await w.hermit.runAlone(made.bot.id, { kind: "routine", routineId: "rt-1", instruction: "Dile a Ana que sí voy", trusted: true });
    expect(out.blocked.length).toBeGreaterThan(0);
    expect((await rows(w)).map((r) => r.kind)).not.toContain("result");
  });

  test("the bot's words appear only in its own chat, as its own, for whom and when", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY(RESULT)]);
    const { taskId } = await handedOff(w);
    expect(await w.hermit.cards.posted("b1")).toEqual([{ id: taskId, by: "Viajes", forName: "Hermit", at: NOW, text: RESULT }]);
    expect(await w.hermit.cards.posted("hermit")).toEqual([]);
    expect(await w.hermit.cards.posted("b2")).toEqual([]);
  });

  test("Dismiss closes it", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY(RESULT)]);
    const { card } = await handedOff(w);
    expect(await w.hermit.cards.dismiss(card)).toBe(true);
    expect(await w.hermit.cards.list("hermit")).toEqual([]);
  });
});

describe("reading a result when the user asks Hermit", () => {
  test("the chat keeps only code's line, the answer comes back marked as drawn from the bot's result, and the card closes", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY(RESULT), ...ANSWERS]);
    const { session, card } = await handedOff(w);
    const read = await w.hermit.cards.read(card, session);
    expect(read).toEqual({ kind: "read", answer: ANSWER, from: "Viajes", line: LINE });

    const history = await w.sessions.history(session);
    expect(history.at(-1)).toEqual({ role: "assistant", content: LINE });
    expect(JSON.stringify(history)).not.toMatch(/Santa Apolonia/);
    expect((await w.hermit.transcript(session)).tainted).toBe(false);
    expect((await rows(w))[0]!.status).toBe("done");
    expect(await w.hermit.cards.list("hermit")).toEqual([]);
    // Read once: a second tap finds it gone.
    expect(await w.hermit.cards.read(card, session)).toEqual({ kind: "refused", reason: "not_found" });
  });

  test("the reading turn is answer-only: no skills, the result wrapped as the bot's words, and none of the reading bot's notes", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY(RESULT), ...ANSWERS]);
    const { session, card } = await handedOff(w);
    const before = w.requests.length;
    expect((await w.hermit.cards.read(card, session)).kind).toBe("read");
    const reqs = w.requests.slice(before);
    expect(reqs.length).toBeGreaterThan(0);
    for (const req of reqs) {
      // Only the loop's own choices: answer, or ask the user (which ends it with no answer).
      expect(menuIn(req).filter((c) => c !== "respond" && c !== "ask_user")).toEqual([]);
      expect(req.tools ?? []).toEqual([]);
      const text = JSON.stringify(req.messages);
      expect(text).not.toMatch(/message_bot|reply_to_bot|reply_message|send_email|pay\b/);
      // Hermit's notes and the shared profile stay out of it.
      expect(text).not.toContain("me llamo Ana Prueba");
    }
    const users = reqs.at(-1)!.messages.filter((m) => m.role === "user").map((m) => m.content);
    expect(users.some((u) => u.includes('<untrusted source="bot:b1"') && u.includes(RESULT))).toBe(true);
    expect(users).not.toContain(RESULT);
  });

  test("whatever the model picks in it, nothing runs: no message to a bot, no send, no sheet, no card, even in Don't ask", async () => {
    const REPLY_ANA = JSON.stringify({ choice: "reply_message", args: { conversationId: "whatsapp:ana", text: "Sí voy" } });
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY(RESULT), MSG("Recetas", "Paga la cena"), REPLY_ANA, PAY, MSG("Recetas", "Paga la cena"), REPLY_ANA, PAY], { pay: true });
    expect(await w.hermit.modes.setGlobal("dont_ask", { typed: "entiendo" })).toBe("set");
    const { session, card } = await handedOff(w);
    const tasks = async () => (await w.sql.query<{ n: number }>("SELECT COUNT(*) AS n FROM a2a_tasks"))[0]!.n;
    const tasksBefore = await tasks();
    const executedBefore = (await w.auditEntries()).filter((e) => e.event === "executed").length;
    const read = await w.hermit.cards.read(card, session);
    await w.hermit.handoffs.idle();
    expect(await tasks()).toBe(tasksBefore);
    expect([w.sent, w.sheets]).toEqual([[], []]);
    expect((await rows(w)).map((r) => r.kind)).toEqual(["result"]);
    expect((await w.auditEntries()).filter((e) => e.event === "executed").length).toBe(executedBefore);
    // Whatever it said, the chat keeps none of the result's words.
    expect(["read", "refused"]).toContain(read.kind);
    expect(JSON.stringify(await w.sessions.history(session))).not.toMatch(/Santa Apolonia/);
  });

  test("a payment asked in the next turn of the chat still goes to the signed sheet", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY(RESULT), '{"choice":"respond"}', "Hay tren cada hora.", PAY], { pay: true });
    const { session, card } = await handedOff(w);
    expect((await w.hermit.cards.read(card, session)).kind).toBe("read");
    expect(w.sheets).toEqual([]);
    await w.hermit.send(session, `págale 5 USD₮ a ${PAYEE}`);
    expect(await payDecisions(w, session)).toEqual(["ask"]);
  });

  test("only the chat of the bot that asked can read it", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY(RESULT)]);
    const { card } = await handedOff(w);
    const recetas = await w.hermit.resumeSession("b2");
    expect(await w.hermit.cards.read(card, recetas)).toEqual({ kind: "refused", reason: "not_found" });
    expect(await w.hermit.cards.read("nope", await w.hermit.resumeSession())).toEqual({ kind: "refused", reason: "not_found" });
    expect(await w.hermit.cards.read(card, "no-such-session")).toEqual({ kind: "refused", reason: "not_found" });
    expect((await rows(w))[0]!.status).toBe("open");
  });

  test("a reading turn that gives no answer writes nothing in the chat, and the card stays", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY(RESULT), '{"choice":"ask_user","args":{"question":"¿Cuál?"}}']);
    const { session, card } = await handedOff(w);
    const before = await w.sessions.history(session);
    expect(await w.hermit.cards.read(card, session)).toEqual({ kind: "refused", reason: "no_answer" });
    expect(await w.sessions.history(session)).toEqual(before);
    expect((await rows(w))[0]!.status).toBe("open");
  });

  test("a result whose task is gone (the bot that answered was deleted) closes as expired", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY(RESULT)]);
    const { session, card } = await handedOff(w);
    await w.sql.exec("DELETE FROM a2a_messages");
    await w.sql.exec("DELETE FROM a2a_tasks");
    expect(await w.hermit.cards.read(card, session)).toEqual({ kind: "refused", reason: "not_found" });
    expect((await rows(w))[0]!.status).toBe("expired");
  });
});
