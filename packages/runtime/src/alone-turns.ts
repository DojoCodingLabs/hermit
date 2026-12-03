import {
  addReads, botInput, runTurn, wrapUntrusted,
  type AuditSink, type LoopDeps, type PeopleDeps, type SignedBlockCode, type SkillRuntime, type StepEvent, type TurnResult,
} from "@hermit/agent";
import { holds, stricterMode, withPay, defaultRules, type PolicyDecision } from "@hermit/cage";
import type { ApprovalPort, BotCardsStore, PermissionMode, ReadKind, RenderContext, Sessions, SessionState, SkillDef, StopSignal, TaintSource } from "@hermit/core";
import type { CompletionEngine } from "@hermit/model";
import type { BotTurn } from "./bot-turns.ts";
import type { RunPriority } from "./bot-api.ts";
import type { RunQueue } from "./run-queue.ts";

/** Maximum model calls an alone turn may make before ending cleanly (spec 6.7). */
export const ALONE_MAX_MODEL_CALLS = 3;
/** Maximum wall-clock duration for an alone turn before ending cleanly (spec 6.7). */
export const ALONE_MAX_MS = 90_000;

export type AloneTurnInput =
  | {
      kind: "handoff";
      fromBotId: string;
      text: string;
      reads?: readonly ReadKind[];
      /** #90: the A2A task this turn answers. */
      taskId?: string;
      /**
       * R3: the mode the sending turn ran in, recorded by code when the task was written, never from the model. The turn
       * decides with the stricter of it and the receiver's own; absent, Ask.
       */
      senderMode?: PermissionMode;
    }
  | { kind: "routine"; routineId: string; instruction: string; trusted: boolean; taintKind?: TaintSource["kind"] };

export interface BlockedFollowUp {
  skill: string;
  reason: string;
  followUp?: "suggestion" | "money_note";
  code?: SignedBlockCode;
}

export interface AloneTurnLive {
  onEvent?(e: StepEvent): void;
  signal?: StopSignal;
}

export interface AloneTurnResult {
  kind: "final" | "needs_user" | "budget" | "stopped" | "error";
  sessionId: string;
  text?: string;
  question?: string;
  code?: "max_steps" | "repair_failed" | "model_error";
  modelCalls: number;
  executed: Array<{ skill: string; ok: boolean }>;
  blocked: BlockedFollowUp[];
  untrusted: boolean;
  /** #90: what the turn's session read, private data or the web, for an answer's provenance (#80 point 2). */
  reads: ReadKind[];
}

export interface AloneTurnDeps {
  sessions: Sessions;
  queue: RunQueue;
  audit: AuditSink;
  clearing: ReadonlySet<string>;
  markRunning(botId: string, sessionId: string): () => void;
  turnFor(botId: string): Promise<BotTurn>;
  engineAt(priority: RunPriority): CompletionEngine;
  modelFor(turn: BotTurn, engine: CompletionEngine, extraSkills: readonly SkillDef[]): LoopDeps["model"];
  skillsFor(opts: {
    botId: string;
    turn: BotTurn;
    engine: CompletionEngine;
    userText: string;
    signal: StopSignal;
    held: (def: SkillDef, source?: string) => boolean;
    /** #90: the A2A task a handoff turn answers. */
    taskId?: string;
    /** R3: the mode this turn decides with, which a message_bot it sends records for the receiver. */
    mode: PermissionMode;
  }): Promise<{ skills: SkillRuntime[]; extraDefs: SkillDef[] }>;
  render(): Promise<RenderContext>;
  peopleFor(turn: BotTurn): PeopleDeps | undefined;
  hasPayments: boolean;
  timeZone(): string;
  now(): number;
  newId(): string;
  onBlockedEvent?(sessionId: string, skill: string): Promise<void>;
  /** #92: where what the turn couldn't do alone is kept, as cards in the bot's chat. Without it, nothing is kept. */
  cards?: BotCardsStore;
}

/** A step the cage turned into a follow-up, as it stood when it was blocked. */
export interface FollowUp {
  skill: string;
  followUp: "suggestion" | "money_note";
  args?: Record<string, unknown>;
  argsHash?: string;
  taintKind?: TaintSource["kind"];
  reads: ReadKind[];
}

/**
 * #92 (spec 6.4, Q206): one card per distinct step. A suggestion keeps the skill, its exact arguments and hash, and what
 * tainted the run; a payment or a login keeps only that it was one, never its amount, payee, site or arguments.
 */
export async function keepCards(
  cards: BotCardsStore,
  ctx: { botId: string; sessionId: string; newId(): string; risk(skill: string): string | undefined },
  followUps: readonly FollowUp[],
): Promise<void> {
  const seen = new Set<string>();
  for (const f of followUps) {
    if (f.followUp === "money_note") {
      const kind = ctx.risk(f.skill) === "credential" ? "login_note" : "money_note";
      if (seen.has(kind)) continue;
      seen.add(kind);
      await cards.add({ id: ctx.newId(), botId: ctx.botId, sessionId: ctx.sessionId, kind, fields: {}, kinds: [] });
      continue;
    }
    if (!f.args || !f.argsHash) continue;
    const key = `${f.skill}:${f.argsHash}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await cards.add({
      id: ctx.newId(), botId: ctx.botId, sessionId: ctx.sessionId, kind: "suggestion",
      fields: { skill: f.skill, args: f.args, argsHash: f.argsHash, ...(f.taintKind ? { taintKind: f.taintKind } : {}) },
      kinds: f.reads,
    });
  }
}

const NEVER_APPROVE: ApprovalPort = {
  request: async () => ({ kind: "denied", reason: "unattended" }),
};

function prepareInput(input: AloneTurnInput, now: () => number, newId: () => string): {
  priority: RunPriority;
  userText: string;
  untrustedPrompt?: string;
  taintSource?: TaintSource;
  extraReads: readonly ReadKind[];
} {
  if (input.kind === "handoff") {
    const wrapped = botInput({ botId: input.fromBotId, text: input.text, seal: newId(), at: now() });
    return {
      priority: "handoff",
      userText: "",
      untrustedPrompt: wrapped.text,
      taintSource: wrapped.taint,
      extraReads: input.reads ?? [],
    };
  }
  if (input.trusted) {
    return { priority: "routine", userText: input.instruction, extraReads: [] };
  }
  return {
    priority: "routine",
    userText: "",
    untrustedPrompt: wrapUntrusted(input.instruction, "routine", newId()),
    taintSource: { kind: input.taintKind ?? "web", ref: input.routineId, at: now() },
    extraReads: [],
  };
}

function createStepBudget(engine: CompletionEngine, now: () => number, callerSignal?: StopSignal) {
  const startedAt = now();
  let calls = 0;
  let hit = false;
  const controller = new AbortController();
  const trip = () => {
    if (hit) return;
    hit = true;
    controller.abort();
  };
  const onCallerAbort = () => controller.abort();
  if (callerSignal?.aborted) controller.abort();
  else callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

  const timer = setTimeout(trip, ALONE_MAX_MS);
  if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
    timer.unref();
  }

  const budgeted: CompletionEngine = {
    complete(req) {
      if (controller.signal.aborted) return Promise.reject(new Error("Alone turn stopped."));
      if (calls >= ALONE_MAX_MODEL_CALLS || now() - startedAt >= ALONE_MAX_MS) {
        trip();
        return Promise.reject(new Error("Alone turn step budget exhausted."));
      }
      calls++;
      return engine.complete(req);
    },
  };

  return {
    engine: budgeted,
    signal: controller.signal,
    modelCalls: () => calls,
    budgetHit: () => hit,
    cleanup() {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    },
  };
}

function toOutcome(result: TurnResult, session: SessionState, ctx: {
  sessionId: string;
  modelCalls: number;
  executed: Array<{ skill: string; ok: boolean }>;
  blocked: BlockedFollowUp[];
  budgetHit: boolean;
}): AloneTurnResult {
  const base = {
    sessionId: ctx.sessionId,
    modelCalls: ctx.modelCalls,
    executed: ctx.executed,
    blocked: ctx.blocked,
    untrusted: session.taint.length > 0,
    reads: [...(session.reads ?? [])],
  };
  if (ctx.budgetHit) return { kind: "budget", ...base };
  if (result.kind === "final") return { kind: "final", text: result.text, ...base };
  if (result.kind === "needs_user") return { kind: "needs_user", question: result.question, ...base };
  if (result.kind === "stopped") return { kind: "stopped", ...base };
  return { kind: "error", code: result.code, ...base };
}

/**
 * Runs one unattended turn for `botId` (a handoff from another bot or a scheduled routine):
 * - Starts a fresh `attended: false` session so the bot's attended chats stay untouched.
 * - Holds `handoff` or `routine` priority in the run queue so user turns still preempt between model calls.
 * - Marks the bot running for the duration so delete/reset/clear refuse `busy`.
 * - Caps the turn at 3 model calls and ~90 s, and never opens an approval sheet.
 */
export async function runAloneTurn(
  deps: AloneTurnDeps,
  botId: string,
  input: AloneTurnInput,
  live: AloneTurnLive = {},
): Promise<AloneTurnResult> {
  if (deps.clearing.has(botId)) throw new Error(`Bot ${botId} is currently clearing.`);
  const prepared = prepareInput(input, deps.now, deps.newId);
  const sessionId = deps.newId();
  const release = deps.queue.hold(prepared.priority);
  const unmark = deps.markRunning(botId, sessionId);
  const budget = createStepBudget(deps.engineAt(prepared.priority), deps.now, live.signal);

  try {
    const turn = await deps.turnFor(botId);
    // R3: a handoff turn runs under the stricter of the sender's mode and its own, so a bot in Ask (or one that read the
    // web) can't get a step run by asking a bot in Don't ask. Money and logins stay notes alone in every mode; the bus
    // skills still run, so reply_to_bot can close the task.
    const cage = input.kind === "handoff" ? { ...turn.cage, mode: stricterMode(turn.cage.mode, input.senderMode ?? "ask") } : turn.cage;
    const session = await deps.sessions.start({ id: sessionId, attended: false, botId });
    addReads(session, turn.profileReads);
    if (prepared.extraReads.length) addReads(session, prepared.extraReads);
    if (prepared.taintSource) await deps.sessions.markTainted(sessionId, prepared.taintSource);
    const taintBefore = session.taint.length;

    const held = (def: SkillDef, source?: string) => holds(cage, { id: def.id, group: def.group, source });
    const built = await deps.skillsFor({
      botId,
      turn,
      engine: budget.engine,
      userText: prepared.userText,
      signal: budget.signal,
      held,
      mode: cage.mode,
      ...(input.kind === "handoff" && input.taskId !== undefined ? { taskId: input.taskId } : {}),
    });
    const peopleDeps = deps.peopleFor(turn);
    const blocked: BlockedFollowUp[] = [];
    const followUps: FollowUp[] = [];
    const executed: Array<{ skill: string; ok: boolean }> = [];

    const result = await runTurn({ session, messages: [] }, prepared.userText, {
      model: deps.modelFor(turn, budget.engine, built.extraDefs),
      skills: built.skills,
      bot: cage,
      prefixCacheKey: turn.cacheKey,
      rules: deps.hasPayments ? withPay(defaultRules()) : defaultRules(),
      approvals: NEVER_APPROVE,
      audit: deps.audit,
      render: deps.render,
      now: deps.now,
      timeZone: deps.timeZone(),
      newId: deps.newId,
      signal: budget.signal,
      ...(prepared.untrustedPrompt !== undefined ? { untrustedPrompt: prepared.untrustedPrompt } : {}),
      ...(peopleDeps ? { people: peopleDeps } : {}),
      onBlocked: (entry: {
        skill: string; reason: string; followUp?: PolicyDecision["followUp"]; code?: SignedBlockCode; args?: Record<string, unknown>; argsHash?: string;
      }) => {
        const { args, argsHash, ...seen } = entry;
        blocked.push(seen);
        if (entry.followUp) {
          const taintKind = session.taint.at(-1)?.kind;
          followUps.push({
            skill: entry.skill, followUp: entry.followUp, ...(args && argsHash ? { args, argsHash } : {}),
            ...(taintKind ? { taintKind } : {}), reads: [...(session.reads ?? [])],
          });
        }
      },
      onEvent: (e) => {
        if (e.kind === "executed") executed.push({ skill: e.skill, ok: e.ok });
        live.onEvent?.(e);
      },
    });

    for (const t of session.taint.slice(taintBefore)) {
      await deps.sessions.markTainted(sessionId, t);
    }
    if (deps.onBlockedEvent) {
      for (const b of blocked) await deps.onBlockedEvent(sessionId, b.skill);
    }
    if (deps.cards && followUps.length) {
      const risks = new Map(built.skills.map((r) => [r.def.id as string, r.def.risk as string]));
      await keepCards(deps.cards, { botId, sessionId, newId: deps.newId, risk: (skill) => risks.get(skill) }, followUps);
    }

    return toOutcome(result, session, {
      sessionId,
      modelCalls: budget.modelCalls(),
      executed,
      blocked,
      budgetHit: budget.budgetHit(),
    });
  } finally {
    budget.cleanup();
    unmark();
    release();
  }
}
