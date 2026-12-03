import { OPEN_TASK_STATES, type A2aStore, type BotCard, type BotCardsStore, type Sessions, type Task } from "@hermit/core";
import type { HandoffFoldState, HandoffFoldView, HandoffThreadView } from "./bot-api.ts";

/**
 * #93 (spec 6.3, 6.8 and 6.9, HM-BOT-02; decided in #79 point 3 and #82 point 2): a handoff, folded into one line in the
 * chat of every bot in its chain, as Grok Bot shows them ("3 messages with Viajes", tap to open).
 *
 * The line is a `bot_cards` row of kind `handoff_fold`, one per chain (an A2A context) and bot, written and kept up to
 * date by code as the chain's tasks change, with code's values only: the chain, the other bot, how many messages, the
 * state and when it last changed. Never a bot's words. The other bot is the one at the other end of this bot's first
 * task in the chain; the count is every message of the chain (requests and results).
 *
 * The line lives in the chat the bot sent from, or else its latest chat; a bot with no chat yet gets it in the chat the
 * user opens next. Nothing here is a chat turn, so neither the line nor the thread enters any chat's history (Q205).
 */

export interface FoldDeps {
  a2a: A2aStore;
  cards: BotCardsStore;
  sessions: Pick<Sessions, "load" | "latest">;
  newId(): string;
}

/** What a handoff_fold card holds. */
interface FoldFields { contextId: string; otherBotId: string; count: number; state: HandoffFoldState; at: number }

const STATES: readonly HandoffFoldState[] = ["working", "done", "failed", "waiting"];

/**
 * The chain's state: working while any task is open (waiting, when code holds it for a budget that comes back
 * tomorrow), failed when any task ended without finishing, else done.
 */
export function chainState(tasks: readonly Task[], waiting = false): HandoffFoldState {
  if (tasks.some((t) => OPEN_TASK_STATES.includes(t.status.state))) return waiting ? "waiting" : "working";
  return tasks.some((t) => t.status.state !== "TASK_STATE_COMPLETED") ? "failed" : "done";
}

/** A chain's messages, oldest first: each task's messages and results, with the bot that wrote them. */
function chainMessages(tasks: readonly Task[]): Array<{ id: string; botId: string; text: string; at: number }> {
  const textOf = (parts: Task["history"][number]["parts"]) =>
    parts.flatMap((p) => ("text" in p && p.text.trim() ? [p.text.trim()] : [])).join("\n");
  return tasks
    .flatMap((t) => [
      ...t.history.map((m) => ({ id: m.messageId, botId: m.senderBotId, text: textOf(m.parts), at: m.createdAt })),
      ...t.artifacts.map((a) => ({ id: a.artifactId, botId: a.senderBotId, text: textOf(a.parts), at: a.createdAt })),
    ])
    .map((m, i) => ({ m, i }))
    .sort((a, b) => a.m.at - b.m.at || a.i - b.i)
    .map(({ m }) => m);
}

/** The bot at the other end of `botId`'s first task in the chain. */
function otherOf(tasks: readonly Task[], botId: string): string | undefined {
  const first = [...tasks].sort((a, b) => a.createdAt - b.createdAt || a.hop - b.hop).find((t) => t.senderBotId === botId || t.receiverBotId === botId);
  return first && (first.senderBotId === botId ? first.receiverBotId : first.senderBotId);
}

/** What a handoff_fold card holds, or undefined when it isn't a whole one. */
export function foldOf(card: BotCard): FoldFields | undefined {
  const { source, contextId, otherBotId, count, state, at } = card.fields;
  if (card.kind !== "handoff_fold" || source !== "handoff" || typeof contextId !== "string" || typeof otherBotId !== "string") return undefined;
  if (typeof count !== "number" || typeof at !== "number" || !STATES.includes(state as HandoffFoldState)) return undefined;
  return { contextId, otherBotId, count, state: state as HandoffFoldState, at };
}

export interface HandoffFolds {
  /**
   * Writes or updates the line of chain `contextId` in each of its bots' chats. `from`: the chat a bot sent from, when
   * known; `waiting`: code holds the chain's open task for tomorrow. Never throws: a line that can't be written leaves
   * the handoff as it is.
   */
  refresh(contextId: string, opts?: { from?: { botId: string; sessionId: string }; waiting?: boolean }): Promise<void>;
  /** The lines in `botId`'s chat `sessionId`, oldest first, with the other bot's name from the roster. */
  list(botId: string, sessionId: string, names: ReadonlyMap<string, string>): Promise<HandoffFoldView[]>;
  /** A line's chain, opened: its messages in order, each with the bot that wrote it. */
  thread(cardId: string, names: ReadonlyMap<string, string>): Promise<HandoffThreadView | undefined>;
}

export function createHandoffFolds(deps: FoldDeps): HandoffFolds {
  /** One refresh per chain at a time, so a slower one never writes over a newer count. */
  const chains = new Map<string, Promise<void>>();

  /** The chat a line goes in: the chat the bot sent from, if it is one of its chats, else its latest, else none yet. */
  const chatOf = async (botId: string, from?: { botId: string; sessionId: string }) => {
    if (from?.botId === botId) {
      const s = await deps.sessions.load(from.sessionId);
      if (s && !s.unattended && s.botId === botId) return s.id;
    }
    return (await deps.sessions.latest(botId)) ?? "";
  };

  const write = async (contextId: string, opts: { from?: { botId: string; sessionId: string }; waiting?: boolean }) => {
    const tasks = await deps.a2a.contextTasks(contextId);
    if (!tasks.length) return;
    const count = chainMessages(tasks).length;
    const state = chainState(tasks, opts.waiting === true);
    const at = Math.max(...tasks.map((t) => t.updatedAt));
    const bots = [...new Set(tasks.flatMap((t) => [t.senderBotId, t.receiverBotId]))];
    for (const botId of bots) {
      const otherBotId = otherOf(tasks, botId);
      if (!otherBotId) continue;
      const fields = { source: "handoff", contextId, otherBotId, count, state, at };
      const line = (await deps.cards.open(botId)).find((c) => foldOf(c)?.contextId === contextId);
      if (line) await deps.cards.update(line.id, fields);
      else await deps.cards.add({ id: deps.newId(), botId, sessionId: await chatOf(botId, opts.from), kind: "handoff_fold", fields, kinds: [] });
    }
  };

  return {
    refresh(contextId, opts = {}) {
      const next = (chains.get(contextId) ?? Promise.resolve()).then(() => write(contextId, opts)).catch(() => {});
      chains.set(contextId, next);
      void next.then(() => {
        if (chains.get(contextId) === next) chains.delete(contextId);
      });
      return next;
    },

    async list(botId, sessionId, names) {
      const out: HandoffFoldView[] = [];
      for (const card of await deps.cards.open(botId)) {
        const f = foldOf(card);
        const name = f && names.get(f.otherBotId);
        if (!f || name === undefined || (card.sessionId !== sessionId && card.sessionId !== "")) continue;
        out.push({ id: card.id, botId, contextId: f.contextId, otherBotId: f.otherBotId, name, count: f.count, state: f.state, at: f.at });
      }
      return out;
    },

    async thread(cardId, names) {
      const card = await deps.cards.get(cardId);
      const f = card && card.status === "open" ? foldOf(card) : undefined;
      const name = f && names.get(f.otherBotId);
      if (!card || !f || name === undefined) return undefined;
      const messages = chainMessages(await deps.a2a.contextTasks(f.contextId)).flatMap((m) => {
        const by = names.get(m.botId);
        return by === undefined || !m.text ? [] : [{ id: m.id, botId: m.botId, by, own: m.botId === card.botId, text: m.text, at: m.at }];
      });
      return { id: card.id, botId: card.botId, name, state: f.state, messages };
    },
  };
}
