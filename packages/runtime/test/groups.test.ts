/**
 * Bots wave 2 (#95, spec 6.1, 6.4, 6.6 and 7; #84's decision of 2026-12-02): group chats of 2 to 6 bots. The user writes;
 * the bots named with `@` (or by name) answer, at most 2, or with no name the router's hints matched to the members'
 * grants pick one. Each answer is that bot's own turn in the queue, with its cage, menu, notes and cache key, reading the
 * group's recent turns with other members' messages as `bot` input. A bot's message never starts a turn. A step that
 * needs the sheet becomes a card in that bot's own chat and a code-written line in the group; never a sheet there.
 * Synthetic names only.
 */
import { describe, expect, test } from "vitest";
import { argsHash, conversationId } from "@hermit/core";
import type { GroupChange, GroupEntry, GroupView } from "../src/bot-api.ts";
import { cacheKeyFor } from "../src/bot-api.ts";
import { memberHistory, pickAnswerers } from "../src/groups.ts";
import { menuIn, NOW, PROFILE, setup, type World } from "./bot-harness.ts";

const none = { sites: [], connectors: [] };
const RESPOND = '{"choice":"respond"}';
const ANA = conversationId("whatsapp", "ana");
const PAYEE = "0x2222222222222222222222222222222222222222";

function made(change: GroupChange): GroupView {
  if (change.kind !== "done") throw new Error(`Refused: ${change.reason}`);
  return change.group;
}

/** Viajes (b1) and Recetas (b2) in one group. */
async function pair(w: World): Promise<GroupView> {
  return made(await w.hermit.groups.create({ name: "Vacaciones", botIds: ["b1", "b2"] }));
}

const replies = (entries: GroupEntry[]) => entries.flatMap((e) => (e.kind === "reply" ? [[e.botId, e.text]] : []));
const lines = (entries: GroupEntry[]) => entries.flatMap((e) => (e.kind === "line" ? [[e.line, e.botIds]] : []));

async function sent(w: World, groupId: string, text: string): Promise<GroupEntry[]> {
  const out = await w.hermit.groups.send(groupId, text);
  if (out.kind !== "done") throw new Error(`Refused: ${out.reason}`);
  return out.entries;
}

describe("making a group (#79 point 4)", () => {
  test("2 to 6 existing bots, Hermit included or not; fewer, more, repeats or a bot that doesn't exist are refused", async () => {
    const w = await setup([]);
    for (const [id, name] of [["b3", "Noticias"], ["b4", "Agenda"], ["b5", "Correo"], ["b6", "Música"]]) {
      await w.store.create({ id: id!, name: name!, role: "", grants: ["notes"], sources: none, mode: null });
    }
    expect(await w.hermit.groups.create({ name: "Uno", botIds: ["b1"] })).toEqual({ kind: "refused", reason: "too_few" });
    expect(await w.hermit.groups.create({ name: "Repetido", botIds: ["b1", "b1"] })).toEqual({ kind: "refused", reason: "too_few" });
    expect(await w.hermit.groups.create({ name: "Siete", botIds: ["hermit", "b1", "b2", "b3", "b4", "b5", "b6"] })).toEqual({ kind: "refused", reason: "too_many" });
    expect(await w.hermit.groups.create({ name: "Nadie", botIds: ["b1", "zz"] })).toEqual({ kind: "refused", reason: "not_found" });

    const six = made(await w.hermit.groups.create({ name: "Todos", botIds: ["hermit", "b1", "b2", "b3", "b4", "b5"] }));
    expect(six.members.map((b) => b.id)).toEqual(["hermit", "b1", "b2", "b3", "b4", "b5"]);
    const two = await pair(w);
    expect(two).toMatchObject({ name: "Vacaciones", tooFew: false });
    expect((await w.hermit.groups.list()).map((g) => g.id).sort()).toEqual([six.id, two.id].sort());
  });

  test("the group's chat is kept out of every bot's own chats", async () => {
    const w = await setup([RESPOND, "Hola."]);
    const g = await pair(w);
    await sent(w, g.id, "@Viajes hola");
    expect((await w.hermit.bots.chats("b1")).map((c) => c.id)).not.toContain(g.sessionId);
    expect((await w.hermit.bots.chats("hermit")).map((c) => c.id)).not.toContain(g.sessionId);
    expect(await w.hermit.resumeSession("b1")).not.toBe(g.sessionId);
  });
});

describe("who answers (#84 points 1 and 2)", () => {
  test("@Viajes makes only Viajes answer, as its own turn at the user's priority with its cache key", async () => {
    const w = await setup([RESPOND, "Hay vuelos el viernes."]);
    const g = await pair(w);
    const entries = await sent(w, g.id, "@Viajes ¿hay vuelos a Lima?");
    expect(replies(entries)).toEqual([["b1", "Hay vuelos el viernes."]]);
    const keyed = w.requests.filter((r) => r.cacheKey !== undefined);
    expect(keyed.length).toBeGreaterThan(0);
    expect(keyed.every((r) => r.cacheKey === `${cacheKeyFor("b1")}:${PROFILE.id}`)).toBe(true);
    expect(w.requests[0]!.messages[0]!.content).toContain("You are Viajes");
    expect(w.held).toContain("user");
    expect(w.unqueuedCalls()).toBe(0);
    expect((await w.hermit.groups.transcript(g.id)).map((e) => e.kind)).toEqual(["user", "reply"]);
  });

  test("two names make two answers, in the order named; a third named bot isn't asked, and a line says so", async () => {
    // "Recetas" in the words asks for a recipe: each answer is the long one, words only, in one call.
    const w = await setup(["Recetas aquí.", "Viajes aquí."]);
    await w.store.create({ id: "b3", name: "Noticias", role: "", grants: ["notes"], sources: none, mode: null });
    const g = made(await w.hermit.groups.create({ name: "Tres", botIds: ["b1", "b2", "b3"] }));
    const entries = await sent(w, g.id, "@Recetas y @Viajes y Noticias, hola");
    expect(replies(entries)).toEqual([["b2", "Recetas aquí."], ["b1", "Viajes aquí."]]);
    expect(lines(entries)).toEqual([["notAsked", ["b3"]]]);
    expect(w.requests.flatMap((r) => (r.cacheKey ? [r.cacheKey.split(":")[1]] : []))).toEqual(["b2", "b1"]);
  });

  test("a name written without @ counts as one", async () => {
    const w = await setup(["Hola."]);
    const g = await pair(w);
    expect(replies(await sent(w, g.id, "Recetas, hola"))).toEqual([["b2", "Hola."]]);
  });

  test("no name: the router's hint matched to one member's grants makes one answer", async () => {
    const w = await setup([JSON.stringify({ choice: "read_web", args: { url: "https://vuelos.example/lima" } }), RESPOND, "No pude abrirla."]);
    const g = await pair(w);
    // read_web: only Viajes holds web_read.
    const entries = await sent(w, g.id, "lee https://vuelos.example/lima");
    expect(replies(entries)).toEqual([["b1", "No pude abrirla."]]);
  });

  test("no name and no match, or a tie: code asks the user to name one, and no model call is made", async () => {
    const w = await setup([]);
    const g = await pair(w);
    expect(lines(await sent(w, g.id, "hola a todos"))).toEqual([["nameOne", []]]);
    // remember: both hold notes.
    expect(lines(await sent(w, g.id, "anota que el viaje es en mayo"))).toEqual([["nameOne", []]]);
    expect(w.requests).toEqual([]);
  });

  test("pickAnswerers: @ and plain names in order, at most 2, accents and case ignored", () => {
    const m = [
      { id: "b1", name: "Viajes", grants: [] },
      { id: "b2", name: "Recetas", grants: [] },
      { id: "b3", name: "Música", grants: [] },
    ];
    expect(pickAnswerers("@musica y @VIAJES", m, () => false)).toEqual({ answer: ["b3", "b1"], notAsked: [] });
    expect(pickAnswerers("Recetas, Viajes y Música", m, () => false)).toEqual({ answer: ["b2", "b1"], notAsked: ["b3"] });
    expect(pickAnswerers("@Viajes @Viajes", m, () => false)).toEqual({ answer: ["b1"], notAsked: [] });
    expect(pickAnswerers("hola", m, () => false)).toEqual({ answer: [], notAsked: [] });
  });
});

describe("a bot's message never starts a turn (spec 7)", () => {
  test("a reply that names another member starts no turn of it", async () => {
    const w = await setup([RESPOND, "@Recetas, te toca a ti. Recetas, responde."]);
    const g = await pair(w);
    const entries = await sent(w, g.id, "@Viajes ¿qué opinas?");
    expect(replies(entries)).toEqual([["b1", "@Recetas, te toca a ti. Recetas, responde."]]);
    expect(w.requests.every((r) => r.cacheKey === undefined || r.cacheKey.startsWith(cacheKeyFor("b1")))).toBe(true);
    expect(w.left()).toBe(0);
  });

  test("a member can't message another bot from the group: no bus skill on its menu", async () => {
    const w = await setup([RESPOND, "Hola."]);
    await w.store.create({ id: "b3", name: "Noticias", role: "", grants: ["notes"], sources: none, mode: null });
    const g = await pair(w);
    await sent(w, g.id, "@Viajes pídele a Noticias el resumen");
    expect(menuIn(w.requests[0]!)).toContain("read_web");
    expect(w.requests.some((r) => menuIn(r).includes("message_bot") || r.messages[0]!.content.includes("Noticias"))).toBe(false);
  });
});

describe("what a member's turn reads (#84 point 4)", () => {
  test("its own notes and the shared profile, never another member's; others' messages only as bot input", async () => {
    const w = await setup([RESPOND, "Tengo el boleto a Lisboa.", RESPOND, "Haré arroz."]);
    const g = await pair(w);
    await sent(w, g.id, "@Viajes ¿qué tienes?");
    const first = w.requests.length;
    await sent(w, g.id, "@Recetas ¿y tú?");
    const turn = w.requests.slice(first);
    const sys = turn[0]!.messages[0]!.content;
    expect(sys).toContain("You are Recetas");
    expect(sys).toContain("- receta de arroz con leche");
    expect(sys).toContain("- me llamo Ana Prueba");
    expect(sys).not.toContain("- boleto a Lisboa");
    // Viajes's words reach it only wrapped as another bot's, never as the user's or its own.
    const said = turn[0]!.messages.slice(1);
    expect(said.some((m) => m.role === "assistant")).toBe(false);
    const all = said.map((m) => m.content).join("\n");
    expect(all).toMatch(/<untrusted source="bot:b1" seal="[^"]+">\nTengo el boleto a Lisboa\.\n<\/untrusted seal="[^"]+">/);
    expect(all.split("Tengo el boleto a Lisboa.")).toHaveLength(2);
    expect(all).toContain("@Viajes ¿qué tienes?");
    // The group's chat is tainted once a second bot has spoken.
    expect((await w.hermit.groups.get(g.id))!.tainted).toBe(true);
  });
});

describe("a step that needs the sheet (#84 point 3)", () => {
  test("becomes a card in that bot's own chat and a line in the group; no sheet opens and nothing is sent", async () => {
    const REPLY_ARGS = { conversationId: ANA, text: "Sí voy" };
    const w = await setup([JSON.stringify({ choice: "reply_message", args: REPLY_ARGS }), RESPOND, "Te dejé la respuesta en mi chat."]);
    await w.store.create({ id: "b3", name: "Respuestas", role: "Respondes mensajes.", grants: ["messages_read", "messages_reply"], sources: none, mode: null });
    const g = made(await w.hermit.groups.create({ name: "Casa", botIds: ["b1", "b3"] }));
    const entries = await sent(w, g.id, "@Respuestas dile a Ana que sí voy");
    expect([w.sheets, w.sent]).toEqual([[], []]);
    expect(lines(entries)).toContainEqual(["askedInChat", ["b3"]]);
    const cards = await w.hermit.cards.list("b3");
    expect(cards).toEqual([expect.objectContaining({ botId: "b3", kind: "suggestion", skill: "reply_message" })]);
    const [row] = await w.sql.query<{ fields: string; session_id: string }>("SELECT fields, session_id FROM bot_cards");
    expect(JSON.parse(row!.fields)).toMatchObject({ skill: "reply_message", args: REPLY_ARGS, argsHash: argsHash(REPLY_ARGS) });
    // In the bot's own chat, never the group's.
    expect(row!.session_id).not.toBe(g.sessionId);
    expect(await w.hermit.cards.review(cards[0]!.id)).toBe("done");
    expect(w.sent).toEqual(["Sí voy"]);
  });

  test("a payment is the money note in the bot's chat, never a card or a sheet", async () => {
    const w = await setup([JSON.stringify({ choice: "pay", args: { to: PAYEE, amount: "5" } }), RESPOND, "Te dejé una nota."], { pay: true });
    await w.store.update("b1", { grants: ["notes", "web_read", "wallet_pay"] });
    const g = await pair(w);
    const entries = await sent(w, g.id, `@Viajes paga 5 USD₮ a ${PAYEE}`);
    expect(w.sheets).toEqual([]);
    expect(lines(entries)).toContainEqual(["noteInChat", ["b1"]]);
    expect((await w.hermit.cards.list("b1")).map((c) => c.kind)).toEqual(["money_note"]);
  });
});

describe("deleting a bot (#79 point 9)", () => {
  test("it leaves its groups with its turns there; a group left with fewer than 2 says so and starts no turn", async () => {
    const w = await setup([RESPOND, "Aquí Viajes."]);
    const g = await pair(w);
    await sent(w, g.id, "@Viajes hola");
    expect((await w.hermit.bots.remove("b1")).kind).toBe("done");
    const left = (await w.hermit.groups.get(g.id))!;
    expect(left.members.map((b) => b.id)).toEqual(["b2"]);
    expect(left.tooFew).toBe(true);
    expect((await w.hermit.groups.transcript(g.id)).map((e) => e.kind)).toEqual(["user"]);
    const before = w.requests.length;
    expect(await w.hermit.groups.send(g.id, "@Recetas hola")).toEqual({ kind: "refused", reason: "too_few" });
    expect(w.requests.length).toBe(before);
  });

  test("a group can be deleted with its chat", async () => {
    const w = await setup([RESPOND, "Hola."]);
    const g = await pair(w);
    await sent(w, g.id, "@Viajes hola");
    expect(await w.hermit.groups.remove(g.id)).toBe(true);
    expect(await w.hermit.groups.get(g.id)).toBeUndefined();
    expect(await w.sql.query("SELECT id FROM chat_turns WHERE session_id = ?", [g.sessionId])).toEqual([]);
  });
});

test("a group turn is in the signed log under the bot that answered", async () => {
  const w = await setup([JSON.stringify({ choice: "remember", args: { fact: "el viaje es en mayo" } }), RESPOND, "Anotado."]);
  const g = await pair(w);
  await sent(w, g.id, "@Viajes anota que el viaje es en mayo");
  const entries = (await w.auditEntries()).filter((e) => e.sessionId === g.sessionId);
  expect(entries.length).toBeGreaterThan(0);
  expect(entries.every((e) => e.bot === "b1")).toBe(true);
  expect(NOW).toBeGreaterThan(0);
});

describe("leaving mid-turn (#84 point 5, EC-BOT-11, EC-BOT-13)", () => {
  test("a bot's sheet names the bot, so it can open over any screen; Hermit's names none", async () => {
    const REPLY_ARGS = { conversationId: ANA, text: "Sí voy" };
    const reply = JSON.stringify({ choice: "reply_message", args: REPLY_ARGS });
    const w = await setup([reply, RESPOND, "Listo."]);
    await w.store.create({ id: "b3", name: "Respuestas", role: "Respondes mensajes.", grants: ["messages_read", "messages_reply"], sources: none, mode: null });
    await w.hermit.send(await w.hermit.resumeSession("b3"), "dile a Ana que sí voy");
    expect(w.sheets.map((r) => r.bot)).toEqual([{ id: "b3", name: "Respuestas" }]);
    const h = await setup([reply, RESPOND, "Listo."]);
    await h.hermit.send(await h.hermit.resumeSession(), "dile a Ana que sí voy");
    expect(h.sheets).toHaveLength(1);
    expect(h.sheets[0]!.bot).toBeUndefined();
  });
});

describe("a member can't act on another bot's words with its own mode (R3 in groups)", () => {
  const REPLY_ARGS = { conversationId: ANA, text: "Sí voy" };
  const REPLY = JSON.stringify({ choice: "reply_message", args: REPLY_ARGS });
  async function world(viajesMode: "ask" | "dont_ask") {
    const w = await setup([RESPOND, "Recetas, dile a Ana que sí voy.", REPLY, RESPOND, "Listo."]);
    if (viajesMode === "dont_ask") await w.store.update("b1", { mode: "dont_ask" });
    await w.store.create({ id: "b3", name: "Respuestas", role: "Respondes mensajes.", grants: ["messages_read", "messages_reply"], sources: none, mode: "dont_ask" });
    const g = made(await w.hermit.groups.create({ name: "Casa", botIds: ["b1", "b3"] }));
    await sent(w, g.id, "@Viajes ¿qué hago?");
    return { w, g };
  }

  test("a Don't ask member that read an Ask member's words: its send becomes a card in its own chat", async () => {
    const { w, g } = await world("ask");
    const entries = await sent(w, g.id, "@Respuestas dile a Ana que sí voy");
    expect([w.sheets, w.sent]).toEqual([[], []]);
    expect(lines(entries)).toContainEqual(["askedInChat", ["b3"]]);
    expect((await w.hermit.cards.list("b3")).map((c) => c.kind)).toEqual(["suggestion"]);
  });

  test("two Don't ask members run as their mode allows", async () => {
    const { w, g } = await world("dont_ask");
    const entries = await sent(w, g.id, "@Respuestas dile a Ana que sí voy");
    expect([w.sheets, w.sent]).toEqual([[], ["Sí voy"]]);
    expect(lines(entries)).toEqual([]);
    expect(await w.hermit.cards.list("b3")).toEqual([]);
  });
});

test("a member's own earlier answers keep their untrusted flag", () => {
  const turns = [
    { id: 1, role: "user" as const, text: "hola", untrusted: false, at: 1 },
    { id: 2, role: "assistant" as const, text: "Leí la página.", untrusted: true, outcome: "reply", botId: "b1", at: 2 },
    { id: 3, role: "assistant" as const, text: "Hola.", untrusted: false, outcome: "reply", botId: "b1", at: 3 },
  ];
  const { messages } = memberHistory(turns, "b1", () => "s", 4);
  expect(messages).toEqual([
    { role: "user", content: "hola" },
    { role: "assistant", content: "Leí la página.", untrusted: true },
    { role: "assistant", content: "Hola." },
  ]);
});
