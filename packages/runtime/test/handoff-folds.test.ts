/**
 * #93 (spec 6.3, 6.8 and 6.9, HM-BOT-02; decided in #79 point 3 and #82 point 2): a handoff shows folded into one line
 * in the chat of every bot in its chain, written by code: the other bot, how many messages, the time and the state.
 * - The line is a `bot_cards` row of kind `handoff_fold`, one per chain and bot, holding code's values only (the chain,
 *   the other bot, the count, the state, the time). Never a bot's words.
 * - Tapping it opens the chain's messages in order, each with the bot that wrote it.
 * - Neither the line nor the thread ever enters a chat's history, so the model never reads them (Q205).
 * Synthetic names only.
 */
import { describe, expect, test } from "vitest";
import { createA2aStore, type Task } from "@hermit/core";
import { chainState } from "../src/handoff-folds.ts";
import { copy, NOW, setup, type World } from "./bot-harness.ts";

const MSG = (bot: string, request: string) => JSON.stringify({ choice: "message_bot", args: { bot, request } });
const REPLY = (result: string) => JSON.stringify({ choice: "reply_to_bot", args: { result } });
const ASK_V = "Busca trenes de Lisboa a Oporto";
const ASK_R = "Busca una receta para llevar en el tren";
const RESULT = "Arroz con leche en frascos, frío.";

const folds = (w: World) =>
  w.sql.query<{ bot_id: string; session_id: string; fields: string; status: string }>(
    "SELECT bot_id, session_id, fields, status FROM bot_cards WHERE kind = 'handoff_fold' ORDER BY bot_id",
  );

/** Hermit asks Viajes, Viajes passes it on to Recetas, Recetas answers: a chain of three messages. */
async function chainOfThree(w: World) {
  const hermitChat = await w.hermit.resumeSession();
  const viajesChat = await w.hermit.resumeSession("b1");
  await w.hermit.send(hermitChat, "pídele a Viajes que busque trenes de Lisboa a Oporto");
  const delivered = await w.hermit.handoffs.idle();
  return { hermitChat, viajesChat, delivered };
}

describe("a chain of handoffs, folded", () => {
  test("three messages give one line in each bot's chat, \"3 messages with\" the other bot, with its state", async () => {
    const w = await setup([MSG("Viajes", ASK_V), MSG("Recetas", ASK_R), REPLY(RESULT)]);
    const { hermitChat, viajesChat, delivered } = await chainOfThree(w);
    expect(delivered.map((d) => d.state)).toEqual(["TASK_STATE_COMPLETED", "TASK_STATE_COMPLETED"]);

    const [hermit, ...moreHermit] = await w.hermit.cards.folds("hermit", hermitChat);
    expect(moreHermit).toEqual([]);
    expect(hermit).toMatchObject({ botId: "hermit", otherBotId: "b1", name: "Viajes", count: 3, state: "done", at: NOW });
    expect(await w.hermit.cards.folds("b1", viajesChat)).toEqual([
      expect.objectContaining({ botId: "b1", otherBotId: "hermit", name: "Hermit", count: 3, state: "done" }),
    ]);
    // Recetas has no chat yet: its line waits for the chat the user opens next.
    const recetasChat = await w.hermit.resumeSession("b2");
    expect(await w.hermit.cards.folds("b2", recetasChat)).toEqual([
      expect.objectContaining({ botId: "b2", otherBotId: "b1", name: "Viajes", count: 3, state: "done" }),
    ]);
    // Each one is a line of its own chat: not in another chat of the same bot.
    expect(await w.hermit.cards.folds("hermit", await w.hermit.newChat("hermit"))).toEqual([]);
    // Lines are not cards to act on: the chat's card list doesn't hold them.
    expect(await w.hermit.cards.list("hermit")).not.toContainEqual(expect.objectContaining({ id: hermit!.id }));
  });

  test("each line is a handoff_fold card with code's values only, never a bot's words", async () => {
    const w = await setup([MSG("Viajes", ASK_V), MSG("Recetas", ASK_R), REPLY(RESULT)]);
    const { hermitChat, viajesChat } = await chainOfThree(w);
    const rows = await folds(w);
    expect(rows.map((r) => [r.bot_id, r.session_id, r.status])).toEqual([["b1", viajesChat, "open"], ["b2", "", "open"], ["hermit", hermitChat, "open"]]);
    const [task] = await w.sql.query<{ context_id: string }>("SELECT context_id FROM a2a_tasks LIMIT 1");
    expect(JSON.parse(rows[2]!.fields)).toEqual({ source: "handoff", contextId: task!.context_id, otherBotId: "b1", count: 3, state: "done", at: NOW });
    expect(JSON.stringify(rows)).not.toMatch(/Lisboa|receta|Arroz/);
  });

  test("tapping opens the chain's messages in order, each with the bot that wrote it, the other bots' words marked", async () => {
    const w = await setup([MSG("Viajes", ASK_V), MSG("Recetas", ASK_R), REPLY(RESULT)]);
    const { viajesChat } = await chainOfThree(w);
    const [line] = await w.hermit.cards.folds("b1", viajesChat);
    const thread = await w.hermit.cards.thread(line!.id);
    expect(thread).toMatchObject({ botId: "b1", name: "Hermit", state: "done" });
    expect(thread!.messages.map((m) => [m.by, m.own, m.text])).toEqual([
      ["Hermit", false, ASK_V],
      ["Viajes", true, ASK_R],
      ["Recetas", false, RESULT],
    ]);
    expect(await w.hermit.cards.thread("nope")).toBeUndefined();
  });

  test("neither the line nor the thread enters any chat's history, so the model never reads them (Q205)", async () => {
    const w = await setup([MSG("Viajes", ASK_V), MSG("Recetas", ASK_R), REPLY(RESULT)]);
    const { hermitChat, viajesChat } = await chainOfThree(w);
    const [line] = await w.hermit.cards.folds("hermit", hermitChat);
    await w.hermit.cards.thread(line!.id);
    const sessions = await w.sql.query<{ id: string }>("SELECT id FROM sessions");
    for (const { id } of sessions) {
      const said = JSON.stringify(await w.sessions.history(id));
      expect(said).not.toMatch(/mensajes con|messages with|Arroz con leche/);
    }
    // Hermit's chat keeps its own turn as before, ending with code's "sent" line; Viajes's chat has nothing said.
    expect((await w.sessions.history(hermitChat)).at(-1)).toEqual({ role: "assistant", content: copy("es-419", "HM-CHAT-01.bot.handoff.sent", { name: "Viajes" }) });
    expect(await w.sessions.history(viajesChat)).toEqual([]);
    // The next turn in Hermit's chat: the model's request holds neither the line nor the other bots' words.
    w.say('{"choice":"respond"}', "Listo.");
    await w.hermit.send(hermitChat, "gracias");
    expect(JSON.stringify(w.requests.at(-1))).not.toMatch(/mensajes con|Arroz con leche|receta para llevar/);
  });

  test("a receiver that fails leaves the line failed, in both chats", async () => {
    const READ = JSON.stringify({ choice: "read_web", args: { url: "https://otro.example/guia" } });
    const w = await setup([MSG("Viajes", ASK_V), READ, READ, READ, READ]);
    const hermitChat = await w.hermit.resumeSession();
    await w.hermit.send(hermitChat, "pídele a Viajes que busque trenes de Lisboa a Oporto");
    await w.hermit.handoffs.idle();
    expect(await w.hermit.cards.folds("hermit", hermitChat)).toEqual([expect.objectContaining({ name: "Viajes", count: 1, state: "failed" })]);
    expect((await folds(w)).map((r) => JSON.parse(r.fields).state)).toEqual(["failed", "failed"]);
  });

  test("a handoff code refused leaves no line", async () => {
    const w = await setup([MSG("Nadie", ASK_V)]);
    const hermitChat = await w.hermit.resumeSession();
    await w.hermit.send(hermitChat, "pídele a Nadie que busque trenes");
    await w.hermit.handoffs.idle();
    expect(await folds(w)).toEqual([]);
  });

  test("a line whose other bot was deleted is gone", async () => {
    const w = await setup([MSG("Viajes", ASK_V), REPLY(RESULT)]);
    const hermitChat = await w.hermit.resumeSession();
    await w.hermit.send(hermitChat, "pídele a Viajes que busque trenes");
    await w.hermit.handoffs.idle();
    expect(await w.hermit.cards.folds("hermit", hermitChat)).toHaveLength(1);
    await w.store.remove("b1");
    expect(await w.hermit.cards.folds("hermit", hermitChat)).toEqual([]);
  });
});

describe("a chain's state, from its tasks", () => {
  const task = (state: Task["status"]["state"]): Task => ({
    id: state, contextId: "x", senderBotId: "hermit", receiverBotId: "b1", hop: 1, status: { state, timestamp: NOW },
    artifacts: [], history: [], createdAt: NOW, updatedAt: NOW,
  });
  test("working while any task is open; waiting when code holds it for tomorrow; failed if any ended badly; else done", () => {
    expect(chainState([task("TASK_STATE_SUBMITTED")])).toBe("working");
    expect(chainState([task("TASK_STATE_COMPLETED"), task("TASK_STATE_WORKING")])).toBe("working");
    expect(chainState([task("TASK_STATE_SUBMITTED")], true)).toBe("waiting");
    expect(chainState([task("TASK_STATE_COMPLETED")], true)).toBe("done");
    expect(chainState([task("TASK_STATE_COMPLETED"), task("TASK_STATE_FAILED")])).toBe("failed");
    expect(chainState([task("TASK_STATE_CANCELED")])).toBe("failed");
    expect(chainState([task("TASK_STATE_COMPLETED"), task("TASK_STATE_COMPLETED")])).toBe("done");
  });

  test("the store's chain is what the line counts", async () => {
    const w = await setup([MSG("Viajes", ASK_V), REPLY(RESULT)]);
    const hermitChat = await w.hermit.resumeSession();
    await w.hermit.send(hermitChat, "pídele a Viajes que busque trenes");
    await w.hermit.handoffs.idle();
    const [row] = await w.sql.query<{ context_id: string }>("SELECT context_id FROM a2a_tasks");
    const tasks = await createA2aStore(w.sql).contextTasks(row!.context_id);
    expect(chainState(tasks)).toBe("done");
    expect(await w.hermit.cards.folds("hermit", hermitChat)).toEqual([expect.objectContaining({ count: 2, state: "done" })]);
  });
});
