import { agentCard, MAX_A2A_HOPS, type A2aStore, type AgentCard, type Bot, type BotCardsStore, type PermissionMode, type ReadKind, type SkillDef, type Task, type TaskState } from "@hermit/core";
import type { AuditSink, SkillResult, SkillRuntime } from "@hermit/agent";
import { messageBotDef, replyToBotDef } from "@hermit/skills";
import type { AloneTurnInput, AloneTurnResult } from "./alone-turns.ts";

/**
 * Multi-bot wave 2 (#90, spec 6.3, decided in #79, #80 and #81): handoffs between bots on the in-process A2A bus.
 *
 * message_bot: the model names a bot as the user sees it and writes the request. Code resolves the name from the roster,
 * never the model, refuses a name that isn't a bot and the sender itself, runs HANDOFF_CHECKS in order, and only then
 * writes the task and queues the receiver's alone turn. reply_to_bot: closes the task the turn was started by, and only
 * that one, with the result as the task's artifact.
 *
 * Delivery: the receiver's alone turn runs at "handoff" priority and moves the task to WORKING. Its answer (reply_to_bot,
 * or its final words) writes the artifact and COMPLETED; an error ends FAILED with a code. Every change goes in the signed
 * log as an `a2a` entry with the task's id, the sender as `sessionId` and the receiver as `bot`, and a reason code, never
 * text.
 */

/** Why code refused a handoff, before anything was written. */
export type HandoffRefusal = "unknown" | "self" | "off" | "one_reply" | "hop_cap";

export interface HandoffCheckInput {
  from: Bot;
  to: Bot;
  /** The task the sending turn was started by, when a handoff started it. */
  task?: Task;
  /** The chain the new task joins: the turn's task's, or a new one. */
  contextId: string;
  a2a: A2aStore;
  /** "Bots can message each other", read when the call runs. */
  enabled(): Promise<boolean>;
}

/** One check: undefined passes, a refusal stops the handoff before anything is written or queued. */
export type HandoffCheck = (input: HandoffCheckInput) => Promise<HandoffRefusal | undefined>;

/**
 * The checks code runs, in order, once the name resolved to another bot (spec 6.5). The loop guards and the budget of
 * #91 join this list; the cage decides only after every check passed.
 */
export const HANDOFF_CHECKS: readonly HandoffCheck[] = [
  // The switch: off, no bot messages another, even a turn that started while it was on (#81 point 7).
  async ({ enabled }) => ((await enabled()) ? undefined : "off"),
  // One reply per message: a turn a handoff started can't message its sender, in any chain (#81 point 5).
  async ({ task, to }) => (task && task.senderBotId === to.id ? "one_reply" : undefined),
  // The hop cap: each task in a chain is one hop, and the fifth is refused (#81 point 4).
  async ({ a2a, contextId, task }) => {
    if (!task) return undefined;
    const hops = (await a2a.contextTasks(contextId)).reduce((m, t) => Math.max(m, t.hop), 0);
    return hops + 1 > MAX_A2A_HOPS ? "hop_cap" : undefined;
  },
];

export interface HandoffDelivery {
  taskId: string;
  senderBotId: string;
  receiverBotId: string;
  state: TaskState;
  /** The receiver's alone turn, when it ran. */
  turn?: AloneTurnResult;
}

export interface HandoffDeps {
  a2a: A2aStore;
  roster(): Promise<Bot[]>;
  enabled(): Promise<boolean>;
  audit: AuditSink;
  now(): number;
  newId(): string;
  runAlone(botId: string, input: AloneTurnInput): Promise<AloneTurnResult>;
  /** Code's words in the language of `userText` (the setting's when it says nothing). Without it the model words them. */
  say?(key: string, userText: string, vars?: Record<string, string>): string;
  checks?: readonly HandoffCheck[];
  /**
   * #94: where a handoff's result is kept, as a `result` card in the sender's chat, when the task ends (answered or
   * failed; a task passed on leaves none). Without it, nothing is kept.
   */
  cards?: BotCardsStore;
  /** The sender's latest chat, for a card whose sending session isn't known. */
  latestSession?(botId: string): Promise<string | undefined>;
  /**
   * #93: keeps the chain's folded line in each of its bots' chats up to date, after every change of one of its tasks.
   * `from`: the chat a bot sent from. Without it, no line is kept.
   */
  fold?(contextId: string, opts?: { from?: { botId: string; sessionId: string } }): Promise<void>;
}

/** One turn the bus skills run in. */
export interface BusTurn { botId: string; taskId?: string; mode: PermissionMode }

/** How a bus skill ended its turn, for the delivery to read. */
interface TurnState { ended?: "replied" | "forwarded" | "refused" }

/** A bot's name as people type it: one case, one spacing, composed accents. */
const nameKey = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
/** The same, without the marks message_bot's menu line drops from a name ("Dr. Viajes" is listed as "Dr Viajes"). */
const looseKey = (name: string) => nameKey(name.replace(/[().,;:"'«»“”]/g, " "));

/** The roster's bot by the name the model wrote: exactly, or else the one bot whose name matches without marks. */
function botNamed(roster: readonly Bot[], name: string): Bot | undefined {
  const exact = roster.find((b) => nameKey(b.name) === nameKey(name));
  if (exact) return exact;
  const loose = roster.filter((b) => looseKey(b.name) === looseKey(name));
  return loose.length === 1 ? loose[0] : undefined;
}

const REFUSAL_KEYS: Readonly<Record<HandoffRefusal, string>> = {
  unknown: "HM-CHAT-01.bot.handoff.unknown",
  self: "HM-CHAT-01.bot.handoff.self",
  off: "HM-CHAT-01.bot.handoff.off",
  one_reply: "HM-CHAT-01.bot.handoff.refused",
  hop_cap: "HM-CHAT-01.bot.handoff.refused",
};

const REFUSAL_MODEL_TEXT: Readonly<Record<HandoffRefusal, string>> = {
  unknown: "No bot has that name, so nothing was sent. Tell the user; never guess another bot.",
  self: "That is you, so nothing was sent.",
  off: "Bots can't message each other right now (the user turned it off), so nothing was sent.",
  one_reply: "You can't message the bot that asked you; answer it with reply_to_bot instead. Nothing was sent.",
  hop_cap: "This chain of requests is too long, so nothing was sent.",
};

/** Reason codes for a receiver's turn that ended without an answer. */
const FAILED_REASON: Readonly<Record<AloneTurnResult["kind"], string>> = {
  final: "handoff.empty",
  needs_user: "handoff.needs_user",
  budget: "handoff.budget",
  stopped: "handoff.stopped",
  error: "handoff.error",
};

export interface Handoffs {
  /**
   * The bus skills for one turn of `botId`: message_bot always, reply_to_bot only in a turn task `taskId` started. `mode`:
   * the mode the turn decides with, which message_bot records for the receiver (R3).
   */
  runtimes(turn: BusTurn): SkillRuntime[];
  /** The Agent Cards of the bots `botId` can message: everyone on the roster but itself, in roster order. */
  reachable(botId: string): Promise<AgentCard[]>;
  /** Runs the receiver's alone turn for a submitted task and closes the task with what it did. */
  deliver(taskId: string): Promise<HandoffDelivery>;
  /** Waits until every delivery queued so far (and any they queued) ended; returns those that ended since the last call. */
  idle(): Promise<HandoffDelivery[]>;
}

export function createHandoffs(deps: HandoffDeps): Handoffs {
  const checks = deps.checks ?? HANDOFF_CHECKS;
  const pending = new Set<Promise<unknown>>();
  let finished: HandoffDelivery[] = [];
  /** The bus skills' outcome in each delivery's turn, by task id. */
  const turnStates = new Map<string, TurnState>();
  /**
   * R3: the mode each submitted task's sending turn decided with, set by code when message_bot wrote the task, never from
   * the model's arguments. Delivery reads it once; a task without one (none is delivered after a restart) counts as Ask.
   */
  const senderModes = new Map<string, PermissionMode>();
  /** #94: the session each submitted task was sent from, so its result card lands in that chat. */
  const senderSessions = new Map<string, string>();

  const log = (task: Pick<Task, "id" | "senderBotId" | "receiverBotId">, reason: string) =>
    deps.audit.append({ ts: deps.now(), sessionId: task.senderBotId, event: "a2a", reason, bot: task.receiverBotId, task: task.id });

  const say = (key: string, userText: string, vars?: Record<string, string>) => deps.say?.(key, userText, vars);

  const end = (r: Omit<SkillResult, "reply"> & { reply?: string | undefined }): SkillResult => {
    const { reply, ...rest } = r;
    return reply !== undefined ? { ...rest, reply } : rest;
  };

  const schedule = (taskId: string) => {
    // After the sending call returns: the receiver's turn waits in the queue at "handoff" priority behind it.
    const p: Promise<unknown> = Promise.resolve()
      .then(() => api.deliver(taskId))
      .then((d) => void finished.push(d))
      .catch(() => {})
      .finally(() => pending.delete(p));
    pending.add(p);
  };

  const messageRuntime = (turn: BusTurn, state: TurnState): SkillRuntime => ({
    def: messageBotDef as SkillDef,
    async execute(args, ctx) {
      const said = ctx.userText ?? "";
      const refuse = (why: HandoffRefusal, name?: string): SkillResult => {
        state.ended = "refused";
        return end({ ok: false, modelText: REFUSAL_MODEL_TEXT[why], reply: say(REFUSAL_KEYS[why], said, name ? { name } : undefined) });
      };
      const roster = await deps.roster();
      const from = roster.find((b) => b.id === turn.botId);
      const wanted = typeof args.bot === "string" ? args.bot : "";
      const to = nameKey(wanted) ? botNamed(roster, wanted) : undefined;
      if (!from || !to) return refuse("unknown");
      if (to.id === from.id) return refuse("self");
      const request = typeof args.request === "string" ? args.request.trim() : "";
      if (!request) return { ok: false, modelText: "The request is empty, so nothing was sent. Write what the bot should do." };

      const task = turn.taskId !== undefined ? await deps.a2a.get(turn.taskId) : undefined;
      const contextId = task?.contextId ?? deps.newId();
      for (const check of checks) {
        const why = await check({ from, to, ...(task ? { task } : {}), contextId, a2a: deps.a2a, enabled: deps.enabled });
        if (why) return refuse(why, to.name);
      }

      const created = await deps.a2a.send({
        contextId,
        senderBotId: from.id,
        receiverBotId: to.id,
        ...(task ? { parentTaskId: task.id } : {}),
        parts: [{ text: request }],
        // What the sending run read, for the receiver's private-data split (#80 point 2).
        kinds: [...(ctx.session.reads ?? [])],
      });
      senderModes.set(created.id, turn.mode);
      senderSessions.set(created.id, ctx.session.id);
      await log(created, "a2a.submitted");
      await deps.fold?.(created.contextId, { from: { botId: from.id, sessionId: ctx.session.id } });
      schedule(created.id);
      state.ended = "forwarded";
      return end({
        ok: true,
        modelText: `Sent the request to ${to.name}. It works on it alone and answers later.`,
        reply: say("HM-CHAT-01.bot.handoff.sent", said, { name: to.name }),
      });
    },
  });

  const replyRuntime = (taskId: string, botId: string, state: TurnState): SkillRuntime => ({
    def: replyToBotDef as SkillDef,
    async execute(args, ctx) {
      const said = ctx.userText ?? "";
      const task = await deps.a2a.get(taskId);
      // Only the task this turn was started by, while it is still this bot's to answer (#80 point 1).
      if (!task || task.receiverBotId !== botId || task.status.state !== "TASK_STATE_WORKING") {
        return end({ ok: false, modelText: "No other bot is waiting for an answer from you.", reply: say("HM-CHAT-01.bot.handoff.noTask", said) });
      }
      const result = typeof args.result === "string" ? args.result.trim() : "";
      if (!result) return { ok: false, modelText: "The answer is empty. Write the result first." };
      await deps.a2a.addArtifact({ taskId, senderBotId: botId, parts: [{ text: result }], kinds: [...(ctx.session.reads ?? [])] });
      await deps.a2a.setState(taskId, "TASK_STATE_COMPLETED");
      await log(task, "a2a.completed");
      await deps.fold?.(task.contextId);
      state.ended = "replied";
      const sender = (await deps.roster()).find((b) => b.id === task.senderBotId);
      return end({
        ok: true,
        modelText: "Answered the bot that asked. The request is closed.",
        reply: say("HM-CHAT-01.bot.handoff.replied", said, { name: sender?.name ?? "" }),
      });
    },
  });

  const api: Handoffs = {
    runtimes(turn) {
      const state: TurnState = turn.taskId !== undefined ? (turnStates.get(turn.taskId) ?? {}) : {};
      if (turn.taskId !== undefined) turnStates.set(turn.taskId, state);
      return [messageRuntime(turn, state), ...(turn.taskId !== undefined ? [replyRuntime(turn.taskId, turn.botId, state)] : [])];
    },

    async reachable(botId) {
      return (await deps.roster()).filter((b) => b.id !== botId).map((b) => agentCard(b));
    },

    async deliver(taskId) {
      const task = await deps.a2a.get(taskId);
      if (!task) throw new Error(`No A2A task ${taskId}.`);
      const out = (state: TaskState, turn?: AloneTurnResult): HandoffDelivery => ({
        taskId, senderBotId: task.senderBotId, receiverBotId: task.receiverBotId, state, ...(turn ? { turn } : {}),
      });
      if (task.status.state !== "TASK_STATE_SUBMITTED") return out(task.status.state);
      await deps.a2a.setState(taskId, "TASK_STATE_WORKING");
      await log(task, "a2a.working");
      await deps.fold?.(task.contextId);

      const request = task.history[0];
      const text = (request?.parts ?? []).map((p) => ("text" in p ? p.text : "")).filter(Boolean).join("\n");
      const reads: ReadKind[] = [...(request?.kinds ?? [])];
      const state: TurnState = {};
      turnStates.set(taskId, state);
      const senderMode = senderModes.get(taskId) ?? "ask";
      senderModes.delete(taskId);
      const sentFrom = senderSessions.get(taskId);
      senderSessions.delete(taskId);
      /**
       * #94 (#79 point 3): the result card, written as the task ends, with code's values only: the task, the bot that
       * answered, done or failed, how many results, when. Never the bot's words.
       */
      const keepCard = async (status: "done" | "failed") => {
        if (!deps.cards) return;
        const count = status === "done" ? ((await deps.a2a.get(taskId))?.artifacts.length ?? 0) : 0;
        const sessionId = sentFrom ?? (await deps.latestSession?.(task.senderBotId)) ?? "";
        await deps.cards.add({
          id: deps.newId(), botId: task.senderBotId, sessionId, kind: "result",
          fields: { source: "handoff", taskId, fromBotId: task.receiverBotId, status, count, at: deps.now() },
          kinds: turn?.reads ?? [],
        });
      };
      let turn: AloneTurnResult | undefined;
      try {
        turn = await deps.runAlone(task.receiverBotId, { kind: "handoff", fromBotId: task.senderBotId, text, reads, taskId, senderMode });
      } catch {
        turn = undefined;
      } finally {
        turnStates.delete(taskId);
      }

      const now = await deps.a2a.get(taskId);
      if (!now || now.status.state !== "TASK_STATE_WORKING") {
        // reply_to_bot closed it in the turn: that answer is the result.
        if (now?.status.state === "TASK_STATE_COMPLETED" && state.ended === "replied") await keepCard("done");
        return out(now?.status.state ?? "TASK_STATE_FAILED", turn);
      }
      const close = async (next: "TASK_STATE_COMPLETED" | "TASK_STATE_FAILED", reason: string, logged: string) => {
        await deps.a2a.setState(taskId, next, { reason });
        await log(task, logged);
        await deps.fold?.(task.contextId);
        // Passed on to another bot: no card here, that bot's task is the result.
        if (reason !== "handoff.forwarded") await keepCard(next === "TASK_STATE_COMPLETED" ? "done" : "failed");
        return out(next, turn);
      };
      if (!turn) return close("TASK_STATE_FAILED", "handoff.error", "a2a.failed");
      // Passed on to another bot: that bot answers in its own task.
      if (state.ended === "forwarded") return close("TASK_STATE_COMPLETED", "handoff.forwarded", "a2a.completed");
      const answer = turn.kind === "final" && state.ended === undefined ? (turn.text ?? "").trim() : "";
      if (answer) {
        await deps.a2a.addArtifact({ taskId, senderBotId: task.receiverBotId, parts: [{ text: answer }], kinds: turn.reads });
        return close("TASK_STATE_COMPLETED", "handoff.answered", "a2a.completed");
      }
      return close("TASK_STATE_FAILED", state.ended === "refused" ? "handoff.refused" : FAILED_REASON[turn.kind], "a2a.failed");
    },

    async idle() {
      while (pending.size) await Promise.all([...pending]);
      const done = finished;
      finished = [];
      return done;
    },
  };
  return api;
}
