import {
  agentCard, HANDOFF_TURNS_PER_DAY, HERMIT_BOT_ID, MAX_A2A_HOPS, quietReply,
  type A2aStore, type AgentCard, type Bot, type BotCardsStore, type BotDays, type PermissionMode, type ReadKind, type SkillDef, type Task, type TaskState,
} from "@hermit/core";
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
 *
 * The loop guards (#91, spec 6.5, decided in #81), all code and none the model's judgment, in every mode:
 * - one reply per message, and the hop cap of 4 per chain, are checks in HANDOFF_CHECKS; the hop cap's refusal leaves a
 *   note in Hermit's chat;
 * - the daily budget: a receiver that took HANDOFF_TURNS_PER_DAY handoff turns today (counted in `bot_days`) leaves the
 *   task SUBMITTED, with a line in its chat, until `wake` after local midnight or the user's `run`;
 * - silence over noise: a reply that says nothing (`quietReply`) closes the task COMPLETED with no artifact;
 * - the switch: `setEnabled(false)` cancels every submitted task, with a line in its receiver's chat. Each change of the
 *   switch is a code in the signed log.
 * Every refusal is an `a2a` entry with a code (`a2a.refused.<why>`), by the id of the task the refused turn answers.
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
 * The checks code runs, in order, once the name resolved to another bot (spec 6.5). The budget is checked when the task
 * is delivered, since a task past it waits rather than being refused (#81 point 3); the cage decides only after every
 * check passed.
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
  /** #91: the receiver is out of today's budget, so the task waits, still submitted. */
  waiting?: true;
  /** The receiver's alone turn, when it ran. */
  turn?: AloneTurnResult;
}

export interface HandoffDeps {
  a2a: A2aStore;
  roster(): Promise<Bot[]>;
  enabled(): Promise<boolean>;
  /** #91: writes "Bots can message each other"; only `setEnabled` calls it. */
  writeEnabled(on: boolean): Promise<void>;
  /** #91: each bot's handoff turns today, for the daily budget. */
  days: BotDays;
  audit: AuditSink;
  now(): number;
  newId(): string;
  runAlone(botId: string, input: AloneTurnInput): Promise<AloneTurnResult>;
  /** Code's words in the language of `userText` (the setting's when it says nothing). Without it the model words them. */
  say?(key: string, userText: string, vars?: Record<string, string>): string;
  /** #91: a line in code's words, in the app's language, at the end of a bot's chat. Without it, no line is written. */
  post?(botId: string, key: string, vars?: Record<string, string>): Promise<void>;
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
  fold?(contextId: string, opts?: { from?: { botId: string; sessionId: string }; waiting?: boolean }): Promise<void>;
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
  off: "HM-BOT-02.handoff.off",
  one_reply: "HM-BOT-02.handoff.noReplyBack",
  hop_cap: "HM-BOT-02.handoff.hopCap",
};

const REFUSAL_MODEL_TEXT: Readonly<Record<HandoffRefusal, string>> = {
  unknown: "No bot has that name, so nothing was sent. Tell the user; never guess another bot.",
  self: "That is you, so nothing was sent.",
  off: "Bots can't message each other right now (the user turned it off), so nothing was sent.",
  one_reply: "You can't message the bot that asked you; answer it with reply_to_bot instead. Nothing was sent.",
  hop_cap: "This chain of requests is too long, so nothing was sent.",
};

/** Reason codes for a receiver's turn that ended without an answer. */
const FAILED_REASON: Readonly<Record<Exclude<AloneTurnResult["kind"], "final">, string>> = {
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
  /** #91: "Bots can message each other". */
  enabled(): Promise<boolean>;
  /** #91: the switch. Logged as a code; turned off, every submitted task ends CANCELED with a line in its receiver's chat. */
  setEnabled(on: boolean): Promise<void>;
  /** #91: queues the tasks that wait for a budget their receiver has again (after local midnight). */
  wake(): Promise<void>;
  /** #91: the user's Run in `botId`'s chat: its waiting tasks run now, past the budget, still alone under the mode. */
  run(botId: string): Promise<void>;
  /**
   * #99: the submitted tasks a bots' wake may run now, oldest first: the switch is on, their receiver has budget today,
   * and none is being delivered already.
   */
  ready(): Promise<string[]>;
  /** #99: one wake's step: delivers this task now and waits for it; undefined when it is being delivered already. */
  step(taskId: string): Promise<HandoffDelivery | undefined>;
}

export function createHandoffs(deps: HandoffDeps): Handoffs {
  const checks = deps.checks ?? HANDOFF_CHECKS;
  const pending = new Set<Promise<unknown>>();
  /** Tasks queued for delivery and not ended yet, so a wake doesn't queue one twice. */
  const queued = new Set<string>();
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

  const schedule = (taskId: string, opts: { lift?: boolean } = {}) => {
    if (queued.has(taskId)) return;
    queued.add(taskId);
    // After the sending call returns: the receiver's turn waits in the queue at "handoff" priority behind it.
    const p: Promise<unknown> = Promise.resolve()
      .then(() => deliver(taskId, opts))
      .then((d) => void finished.push(d))
      .catch(() => {})
      .finally(() => {
        queued.delete(taskId);
        pending.delete(p);
      });
    pending.add(p);
  };

  /** The tasks still submitted, for `botId` or for every bot, oldest first. */
  const submitted = async (botId?: string): Promise<Task[]> => {
    const ids = botId !== undefined ? [botId] : (await deps.roster()).map((b) => b.id);
    const all = (await Promise.all(ids.map((id) => deps.a2a.openTasks(id)))).flat();
    return all.filter((t) => t.status.state === "TASK_STATE_SUBMITTED").sort((a, b) => a.createdAt - b.createdAt);
  };

  const nameOf = async (botId: string) => (await deps.roster()).find((b) => b.id === botId)?.name ?? "";

  const messageRuntime = (turn: BusTurn, state: TurnState): SkillRuntime => ({
    def: messageBotDef as SkillDef,
    async execute(args, ctx) {
      const said = ctx.userText ?? "";
      const refuse = (why: HandoffRefusal, vars?: Record<string, string>): SkillResult => {
        state.ended = "refused";
        return end({ ok: false, modelText: REFUSAL_MODEL_TEXT[why], reply: say(REFUSAL_KEYS[why], said, vars) });
      };
      const task = turn.taskId !== undefined ? await deps.a2a.get(turn.taskId) : undefined;
      // #91, #200: every refusal is a code in the signed log, by the id of the task the refused turn answers (none in a
      // user's own turn), with the target bot's id when the name resolved to one; never the name the model wrote.
      const logRefusal = (why: HandoffRefusal, to?: Bot) =>
        deps.audit.append({ ts: deps.now(), sessionId: turn.botId, event: "a2a", reason: `a2a.refused.${why}`, ...(to ? { bot: to.id } : {}), ...(task ? { task: task.id } : {}) });
      const roster = await deps.roster();
      const from = roster.find((b) => b.id === turn.botId);
      const wanted = typeof args.bot === "string" ? args.bot : "";
      const to = nameKey(wanted) ? botNamed(roster, wanted) : undefined;
      if (!from || !to) {
        await logRefusal("unknown");
        return refuse("unknown");
      }
      if (to.id === from.id) {
        await logRefusal("self", to);
        return refuse("self");
      }
      const request = typeof args.request === "string" ? args.request.trim() : "";
      if (!request) return { ok: false, modelText: "The request is empty, so nothing was sent. Write what the bot should do." };

      const contextId = task?.contextId ?? deps.newId();
      for (const check of checks) {
        const why = await check({ from, to, ...(task ? { task } : {}), contextId, a2a: deps.a2a, enabled: deps.enabled });
        if (!why) continue;
        await logRefusal(why, to);
        const vars = { name: from.name, count: String(MAX_A2A_HOPS) };
        // The hop cap's note goes to the coordinator, in Hermit's chat (#81 point 4).
        if (why === "hop_cap") await deps.post?.(HERMIT_BOT_ID, REFUSAL_KEYS.hop_cap, vars);
        return refuse(why, vars);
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
      // Silence over noise (#81 point 6): a reply that says nothing closes the task with no message.
      const quiet = quietReply(result);
      if (!quiet) await deps.a2a.addArtifact({ taskId, senderBotId: botId, parts: [{ text: result }], kinds: [...(ctx.session.reads ?? [])] });
      await deps.a2a.setState(taskId, "TASK_STATE_COMPLETED", { reason: quiet ? "handoff.silent" : "handoff.answered" });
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

    deliver: (taskId) => deliver(taskId),

    async idle() {
      while (pending.size) await Promise.all([...pending]);
      const done = finished;
      finished = [];
      return done;
    },

    enabled: () => deps.enabled(),

    async setEnabled(on) {
      await deps.writeEnabled(on);
      // The user's act in Settings, about no bot (as the global mode is logged): a code, never words.
      await deps.audit.append({ ts: deps.now(), event: "bot", skill: "bot", sessionId: "user", outcome: "ok", reason: on ? "messaging.on" : "messaging.off" });
      if (on) return;
      // #81 point 7: submitted tasks end CANCELED, with one line in each receiver's chat. A running turn finishes its model
      // call and its own reply_to_bot; a message_bot it tries is refused by the switch's check.
      const told = new Set<string>();
      for (const task of await submitted()) {
        await deps.a2a.setState(task.id, "TASK_STATE_CANCELED", { reason: "handoff.off" });
        await log(task, "a2a.canceled");
        await deps.fold?.(task.contextId);
        if (told.has(task.receiverBotId)) continue;
        told.add(task.receiverBotId);
        await deps.post?.(task.receiverBotId, "HM-BOT-02.handoff.off");
      }
    },

    async wake() {
      if (!(await deps.enabled())) return;
      for (const task of await submitted()) {
        if (!(await deps.days.outOfBudget(task.receiverBotId))) schedule(task.id);
      }
    },

    async run(botId) {
      if (!(await deps.enabled())) return;
      for (const task of await submitted(botId)) schedule(task.id, { lift: true });
    },

    async ready() {
      if (!(await deps.enabled())) return [];
      const out: string[] = [];
      for (const task of await submitted()) {
        if (!queued.has(task.id) && !(await deps.days.outOfBudget(task.receiverBotId))) out.push(task.id);
      }
      return out;
    },

    async step(taskId) {
      if (queued.has(taskId)) return undefined;
      queued.add(taskId);
      try {
        return await deliver(taskId);
      } finally {
        queued.delete(taskId);
      }
    },
  };

  async function deliver(taskId: string, opts: { lift?: boolean } = {}): Promise<HandoffDelivery> {
    const task = await deps.a2a.get(taskId);
    if (!task) throw new Error(`No A2A task ${taskId}.`);
    const out = (state: TaskState, turn?: AloneTurnResult): HandoffDelivery => ({
      taskId, senderBotId: task.senderBotId, receiverBotId: task.receiverBotId, state, ...(turn ? { turn } : {}),
    });
    if (task.status.state !== "TASK_STATE_SUBMITTED") return out(task.status.state);
    // The switch went off after the task was written: it ends as the switch ends tasks in flight (#81 point 7).
    if (!(await deps.enabled())) {
      await deps.a2a.setState(taskId, "TASK_STATE_CANCELED", { reason: "handoff.off" });
      await log(task, "a2a.canceled");
      await deps.fold?.(task.contextId);
      return out("TASK_STATE_CANCELED");
    }
    // The daily budget (#81 point 3): the slot is checked and taken in one step, so deliveries running at once can't
    // pass 24. Past it, the task waits, still submitted, with one line in the receiver's chat, written for the oldest
    // task that waits. The user's Run lifts it; the next day's wake runs it.
    if (!(await deps.days.takeHandoff(task.receiverBotId, { lift: opts.lift === true }))) {
      await log(task, "a2a.waiting");
      // #93: the chain's folded line says it waits for tomorrow.
      await deps.fold?.(task.contextId, { waiting: true });
      const [oldest] = await submitted(task.receiverBotId);
      if (oldest?.id === task.id) {
        await deps.post?.(task.receiverBotId, "HM-BOT-02.handoff.budget", { name: await nameOf(task.receiverBotId), count: String(HANDOFF_TURNS_PER_DAY) });
      }
      return { ...out("TASK_STATE_SUBMITTED"), waiting: true };
    }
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
      // reply_to_bot closed it in the turn: that answer is the result, unless it said nothing (#91, silence over noise).
      if (now?.status.state === "TASK_STATE_COMPLETED" && state.ended === "replied" && now.status.reason !== "handoff.silent") await keepCard("done");
      return out(now?.status.state ?? "TASK_STATE_FAILED", turn);
    }
    const close = async (next: "TASK_STATE_COMPLETED" | "TASK_STATE_FAILED", reason: string, logged: string) => {
      await deps.a2a.setState(taskId, next, { reason });
      await log(task, logged);
      await deps.fold?.(task.contextId);
      // Passed on to another bot: no card here, that bot's task is the result. Silence leaves no card either (#91).
      if (reason !== "handoff.forwarded" && reason !== "handoff.silent") await keepCard(next === "TASK_STATE_COMPLETED" ? "done" : "failed");
      return out(next, turn);
    };
    if (!turn) return close("TASK_STATE_FAILED", "handoff.error", "a2a.failed");
    // Passed on to another bot: that bot answers in its own task.
    if (state.ended === "forwarded") return close("TASK_STATE_COMPLETED", "handoff.forwarded", "a2a.completed");
    if (turn.kind === "final" && state.ended === undefined) {
      const answer = (turn.text ?? "").trim();
      // Silence over noise (#81 point 6): words that say nothing close the task with no message and no card.
      if (quietReply(answer)) return close("TASK_STATE_COMPLETED", "handoff.silent", "a2a.completed");
      await deps.a2a.addArtifact({ taskId, senderBotId: task.receiverBotId, parts: [{ text: answer }], kinds: turn.reads });
      return close("TASK_STATE_COMPLETED", "handoff.answered", "a2a.completed");
    }
    return close("TASK_STATE_FAILED", state.ended === "refused" || turn.kind === "final" ? "handoff.refused" : FAILED_REASON[turn.kind], "a2a.failed");
  }
  return api;
}
