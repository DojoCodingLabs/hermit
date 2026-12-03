import { argsHash, skillId, type ApprovalOutcome, type ApprovalPort, type ApprovalRequest, type BotCard, type BotCardsStore, type RenderContext, type SessionState, type TaintSource } from "@hermit/core";
import { decide, defaultRules, type AuditInput, type BotCage, type PolicyRule } from "@hermit/cage";
import type { AuditSink, SkillResult, SkillRuntime } from "@hermit/agent";
import type { BotCardView, CardReview } from "./bot-api.ts";

/**
 * Bots wave 2 (#92, spec 6.4 and 6.6): the cards in a bot's chat. A card never runs anything: Review runs the suggestion
 * the way the night shift's run (`actOnSuggestion`), in the user's own turn, and a money or login note only opens a
 * new chat, where the user asks in their own words (Q206).
 */

export interface ReviewDeps {
  cards: BotCardsStore;
  audit: AuditSink;
  /** The bot's cage as it is now: its grants, sources and the mode in effect. */
  cage(botId: string): Promise<BotCage>;
  /** The bot's skills for an attended turn. */
  skills(botId: string): Promise<readonly SkillRuntime[]>;
  approvals: ApprovalPort;
  /** Trusted data for the sheet, read fresh for it. */
  render(): Promise<RenderContext> | RenderContext;
  now(): number;
  newId(): string;
  /** The chat's rules; today's defaults when absent. */
  rules?: PolicyRule[];
  approvalTimeoutMs?: number;
  verifyApproval?(request: ApprovalRequest, outcome: Extract<ApprovalOutcome, { kind: "approved" }>): boolean;
  /** Marks the bot running while the step runs, so it can't be deleted under it. */
  markRunning?(botId: string, sessionId: string): () => void;
}

const TAINT_WORDS: Record<string, string> = {
  email: "email",
  inbound_message: "messages",
  web: "a web page",
  bot: "another bot's message",
};

/** What a suggestion card holds, read back; undefined when it isn't a whole one. */
function suggestionOf(card: BotCard): { skill: string; args: Record<string, unknown>; argsHash: string; taintKind?: TaintSource["kind"] } | undefined {
  const { skill, args, argsHash: hash, taintKind } = card.fields;
  if (card.kind !== "suggestion" || typeof skill !== "string" || typeof hash !== "string") return undefined;
  if (args === null || typeof args !== "object" || Array.isArray(args)) return undefined;
  return { skill, args: args as Record<string, unknown>, argsHash: hash, ...(typeof taintKind === "string" ? { taintKind: taintKind as TaintSource["kind"] } : {}) };
}

/** What a result card holds (#94): code's values only, never the bot's words. Undefined when it isn't a whole one. */
export function resultOf(card: BotCard): { taskId: string; fromBotId: string; status: "done" | "failed"; count: number; at: number } | undefined {
  const { source, taskId, fromBotId, status, count, at } = card.fields;
  if (card.kind !== "result" || source !== "handoff" || typeof taskId !== "string" || typeof fromBotId !== "string") return undefined;
  if ((status !== "done" && status !== "failed") || typeof count !== "number" || typeof at !== "number") return undefined;
  return { taskId, fromBotId, status, count, at };
}

/**
 * The chat's view of a card: code's facts only, never the arguments or the bot's words. `nameOf`: a bot's name on the
 * roster now; a result from a bot that is gone has no view.
 */
export function cardView(card: BotCard, nameOf: (botId: string) => string | undefined = () => undefined): BotCardView | undefined {
  if (card.kind === "money_note" || card.kind === "login_note") return { id: card.id, botId: card.botId, kind: card.kind, createdAt: card.createdAt };
  if (card.kind === "result") {
    const r = resultOf(card);
    const name = r && nameOf(r.fromBotId);
    if (!r || name === undefined) return undefined;
    return {
      id: card.id, botId: card.botId, kind: "result", fromBotId: r.fromBotId, name, status: r.status, count: r.count, at: r.at,
      readable: r.status === "done" && r.count > 0, createdAt: card.createdAt,
    };
  }
  const s = suggestionOf(card);
  if (!s) return undefined;
  return { id: card.id, botId: card.botId, kind: "suggestion", skill: s.skill, tainted: s.taintKind !== undefined, createdAt: card.createdAt };
}

/**
 * #92: Review on a suggestion card. An attended session (tainted as the run was), the bot's grants and mode as they are
 * now, `decide()`, the sheet built from trusted data, approval bound to the exact arguments with the fingerprint a send
 * needs, and the signed log under the bot's id. The sheet always opens, whatever the mode would allow; arguments that no
 * longer match their hash, a step the cage denies now, a payment or a login are refused, and nothing runs.
 */
export async function reviewCard(deps: ReviewDeps, cardId: string): Promise<Exclude<CardReview, "busy">> {
  const card = await deps.cards.get(cardId);
  if (!card || card.status !== "open") return "gone";
  const s = suggestionOf(card);
  if (!s) return "refused";
  const refuse = async () => {
    await deps.cards.close(card.id, "expired");
    return "refused" as const;
  };
  if (argsHash(s.args) !== s.argsHash) return refuse();
  const runtime = (await deps.skills(card.botId)).find((r) => r.def.id === s.skill);
  // Payments and logins never start from a bot's own work (Q206): never from a card, in any mode.
  if (!runtime || runtime.def.risk === "spend" || runtime.def.risk === "credential") return refuse();

  const bot = await deps.cage(card.botId);
  const session: SessionState = {
    id: `card-${deps.newId()}`,
    taint: s.taintKind ? [{ kind: s.taintKind, ref: `card.${card.id}`, at: card.createdAt }] : [],
    unattended: false,
  };
  const args = s.args;
  const hash = s.argsHash;
  const destination = runtime.destination ? (runtime.destination(args) ?? "") : undefined;
  const call = { id: deps.newId(), skill: skillId(s.skill), args, argsHash: hash, repairs: [], ...(destination !== undefined ? { destination } : {}) };
  const log = (input: Omit<AuditInput, "ts" | "sessionId" | "skill" | "argsHash" | "bot">) =>
    deps.audit.append({ ts: deps.now(), sessionId: session.id, skill: s.skill, argsHash: hash, ...input, bot: card.botId });
  await log({ event: "call_proposed" });
  const decision = decide(call, runtime.def.risk, session, deps.rules ?? defaultRules(), {
    bot, skill: { tier: runtime.def.tier, group: runtime.def.group, source: runtime.source },
  });
  await log({ event: "policy_decided", decision: decision.effect });
  // The cage may only narrow a call; a card runs exactly what was kept, or nothing.
  if (decision.effect === "deny" || decision.args) return refuse();

  const summary = runtime.def.describeAction(args, await deps.render());
  if (summary.unresolved) {
    await log({ event: "approval", outcome: "denied" });
    return refuse();
  }
  const now = deps.now();
  const timeout = deps.approvalTimeoutMs ?? 120_000;
  const request: ApprovalRequest = {
    id: call.id,
    call: { id: call.id, skill: call.skill, argsHash: hash },
    summary,
    // A send always needs the fingerprint, whatever the mode (FR-CAGE-02).
    requireBiometric: decision.requireBiometric || runtime.def.risk === "send",
    ...(s.taintKind ? { taintWarning: `Suggested after reading ${TAINT_WORDS[s.taintKind] ?? TAINT_WORDS.inbound_message}`, taintKind: s.taintKind } : {}),
    expiresAt: now + timeout,
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<ApprovalOutcome>((resolve) => {
    timer = setTimeout(() => resolve({ kind: "expired" }), timeout);
  });
  const outcome = await Promise.race([
    Promise.resolve().then(() => deps.approvals.request(request)).catch((): ApprovalOutcome => ({ kind: "denied", reason: "approval failed" })),
    expired,
  ]).finally(() => clearTimeout(timer));
  const approved =
    outcome.kind === "approved" &&
    outcome.argsHash === hash &&
    (!request.requireBiometric || outcome.biometric) &&
    (deps.verifyApproval ? deps.verifyApproval(request, outcome) : true);
  await log({ event: "approval", outcome: approved ? "ok" : outcome.kind === "expired" ? "expired" : "denied" });
  // Not approved: the card stays, for another look later.
  if (!approved) return "declined";
  // Acted on from here: a second tap never runs it twice.
  if (!(await deps.cards.close(card.id, "done"))) return "gone";

  const unmark = deps.markRunning?.(card.botId, session.id);
  let result: SkillResult;
  try {
    result = await runtime.execute(args, {
      session, approvedArgsHash: hash, bot, ...(summary.binding ? { approvedBinding: summary.binding } : {}), ...(destination !== undefined ? { destination } : {}),
    });
  } catch {
    result = { ok: false, modelText: "failed", untrusted: false };
  } finally {
    unmark?.();
  }
  await log({ event: "executed", outcome: result.ok ? "ok" : "error" });
  return result.ok ? "done" : "failed";
}
