import { botInput } from "@hermit/agent";
import { HERMIT_BOT_ID, spokenClock, type A2aStore, type BotCardsStore, type BotsStore, type Sessions, type SqlPort, type TaintSource, type Task } from "@hermit/core";
import type { PostedResultView, ResultRead } from "./bot-api.ts";
import { resultOf } from "./suggestion-cards.ts";

/**
 * #94 (spec 6.4, decided in #82 and #79 point 3): a bot's results reach other chats as cards code writes, and chats stay
 * clean.
 *
 * The card itself is a `bot_cards` row of kind `result`, written by the handoff when its task ends (handoffs.ts), with
 * code's values only. The bot's words stay in its task, shown in its own chat (`posted`), marked as its own.
 *
 * Reading (#82 point 1): only when the user asks, in the chat of the bot that asked for it. The reading turn is
 * answer-only (`readTurn`): no skills, none of the alone-mode allowances and none of the reading bot's notes, with the
 * result wrapped as that bot's words and the session tainted with the `bot` kind. The chat keeps the user's ask and
 * code's line (HM-CHAT-01.result.readLine), never the result or the answer drawn from it, so it stays clean for payments
 * and logins. The user's ask is the tap on Read, worded by code (HM-BOT-02.result.ask) unless they typed their own.
 */

export interface ResultsDeps {
  sql: SqlPort;
  cards: BotCardsStore;
  a2a: A2aStore;
  store: BotsStore;
  sessions: Sessions;
  timeZone(): string;
  language(): "es-419" | "en";
  copy(language: "es-419" | "en", key: string, vars?: Record<string, string>): string;
  now(): number;
  newId(): string;
  /**
   * The answer-only turn for `botId`: `untrusted` (already wrapped, tainting the turn with `taint`) and the user's
   * `question`. The answer's words, or undefined when it gave none.
   */
  readTurn(botId: string, input: { untrusted: string; taint: TaintSource; question: string }): Promise<string | undefined>;
}

/** The newest results a bot's own chat shows. */
const LIMIT = 20;

const textOf = (task: Task) =>
  task.artifacts.flatMap((a) => a.parts.flatMap((p) => ("text" in p && p.text.trim() ? [p.text.trim()] : []))).join("\n");

/** The results a bot wrote for others, newest first, for its own chat. */
export async function postedResults(deps: Pick<ResultsDeps, "sql" | "a2a" | "store">, botId: string): Promise<PostedResultView[]> {
  const rows = await deps.sql.query<{ id: string }>(
    "SELECT id FROM a2a_tasks WHERE receiver_bot_id = ? AND state = 'TASK_STATE_COMPLETED' ORDER BY updated_at DESC, rowid DESC LIMIT ?",
    [botId, LIMIT],
  );
  if (!rows.length) return [];
  const names = new Map((await deps.store.list()).map((b) => [b.id, b.name]));
  const out: PostedResultView[] = [];
  for (const { id } of rows) {
    const task = await deps.a2a.get(id);
    const text = task ? textOf(task) : "";
    if (task && text) out.push({ id, by: names.get(botId) ?? "", forName: names.get(task.senderBotId) ?? "", at: task.updatedAt, text });
  }
  return out;
}

/** The user asked Hermit about result card `cardId` in `sessionId`'s chat. */
export async function readResult(deps: ResultsDeps, cardId: string, sessionId: string, question?: string): Promise<ResultRead> {
  const notFound = { kind: "refused", reason: "not_found" } as const;
  const card = await deps.cards.get(cardId);
  const fields = card && card.status === "open" ? resultOf(card) : undefined;
  if (!card || !fields) return notFound;
  const session = await deps.sessions.load(sessionId);
  if (!session || (session.botId ?? HERMIT_BOT_ID) !== card.botId) return notFound;
  const task = await deps.a2a.get(fields.taskId);
  if (!task || task.senderBotId !== card.botId) {
    // The task is gone (the bot that answered was deleted): nothing will ever be read from this card.
    await deps.cards.close(card.id, "expired");
    return notFound;
  }
  const text = task.status.state === "TASK_STATE_COMPLETED" ? textOf(task) : "";
  if (!text) return { kind: "refused", reason: "not_readable" };

  const language = deps.language();
  const name = (await deps.store.get(task.receiverBotId))?.name ?? "";
  const asked = question?.trim() || deps.copy(language, "HM-BOT-02.result.ask", { name });
  const wrapped = botInput({ botId: task.receiverBotId, text, seal: deps.newId(), at: deps.now() });
  const answer = (await deps.readTurn(card.botId, { untrusted: wrapped.text, taint: wrapped.taint, question: asked }))?.trim();
  if (!answer) return { kind: "refused", reason: "no_answer" };

  // The chat keeps the user's ask and code's line, never the result or the answer drawn from it.
  const line = deps.copy(language, "HM-CHAT-01.result.readLine", { name, time: spokenClock(task.updatedAt, deps.timeZone(), language) });
  await deps.sessions.addTurn(sessionId, { role: "user", text: asked, untrusted: false });
  await deps.sessions.addTurn(sessionId, { role: "assistant", text: line, untrusted: false, outcome: "reply" });
  await deps.cards.close(card.id, "done");
  return { kind: "read", answer, from: name, line };
}
