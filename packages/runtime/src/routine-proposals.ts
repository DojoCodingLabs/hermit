import { nextRun, type SkillDef, type TaintSource } from "@hermit/core";
import type { SkillRuntime } from "@hermit/agent";
import { botRoleText } from "@hermit/model";
import { proposeRoutineDef, routineWords } from "@hermit/skills";
import type { RoutineProposalView } from "./bot-api.ts";

/**
 * Multi-bot wave 2 (#98, spec 6.7, 6.8 and 7, decided in #80 and #83): routines a bot proposes for itself from its chat.
 * propose_routine creates nothing: code reads the words for when with the routine parser and keeps an offer, by a
 * one-time id, for ROUTINE_PROPOSAL_TTL_MS; the chat shows a card the app draws from it. The routine exists only once the
 * user taps Create (HermitBots.createRoutine). Offers live in memory, as Hermit's bot proposals do (bot-proposals.ts).
 */

/** How long an offer lasts, as a bot proposal's. */
export const ROUTINE_PROPOSAL_TTL_MS = 30 * 60_000;

export interface RoutineProposals {
  offer(p: { botId: string; instruction: string; words: string; rule: RoutineProposalView["rule"]; tainted: boolean; taintKind?: TaintSource["kind"] }): RoutineProposalView;
  peek(offerId: string): RoutineProposalView | undefined;
  /** One use: the offer, gone from then on. */
  claim(offerId: string): RoutineProposalView | undefined;
}

const copyOf = (v: RoutineProposalView): RoutineProposalView => ({ ...v, rule: JSON.parse(JSON.stringify(v.rule)) as RoutineProposalView["rule"] });

export function createRoutineProposals(deps: { newId(): string; now(): number; timeZone(): string }): RoutineProposals {
  const offers = new Map<string, { view: RoutineProposalView; at: number }>();
  const expired = (o: { at: number }) => deps.now() - o.at > ROUTINE_PROPOSAL_TTL_MS;
  const live = (offerId: string): RoutineProposalView | undefined => {
    const o = offers.get(offerId);
    if (!o) return undefined;
    if (!expired(o)) return o.view;
    offers.delete(offerId);
    return undefined;
  };
  return {
    offer(p) {
      for (const [id, o] of offers) if (expired(o)) offers.delete(id);
      const at = deps.now();
      const view: RoutineProposalView = {
        offerId: deps.newId(), botId: p.botId, instruction: p.instruction, words: p.words, rule: p.rule,
        // The battery floor, as the store keeps it: the card says "around" (Q202).
        nextAt: nextRun(p.rule, at, { timeZone: deps.timeZone(), charging: false }),
        tainted: p.tainted, ...(p.tainted && p.taintKind ? { taintKind: p.taintKind } : {}),
      };
      offers.set(view.offerId, { view, at });
      return copyOf(view);
    },
    peek(offerId) {
      const view = live(offerId);
      return view && copyOf(view);
    },
    claim(offerId) {
      const view = live(offerId);
      offers.delete(offerId);
      return view && copyOf(view);
    },
  };
}

/**
 * propose_routine for one attended turn of `botId` (code sets the bot, never the model). It reads the model's words for
 * when in code and ends the turn with code's words in the language of the user's (`say`): the offer, or the question
 * when it couldn't read them (#83 point 5). A session that read others' text, in this turn or before it, makes a
 * tainted offer, whose card offers only Review (#80 point 6). `onOffer` hands the card's view to the turn.
 */
export function proposeRoutineRuntime(deps: {
  botId: string;
  proposals: RoutineProposals;
  say(key: string, userText: string): string;
  onOffer(v: RoutineProposalView): void;
  now(): number;
  timeZone(): string;
}): SkillRuntime {
  return {
    def: proposeRoutineDef as SkillDef,
    async execute(args, ctx) {
      // Only attended turns get it; an alone turn's words are never the user's.
      if (ctx.session.unattended) return { ok: false, modelText: "Routines are proposed only in the user's own chat." };
      // One line, quotation marks made apostrophes and the untrusted markers neutralized, so it can't break the card.
      const instruction = botRoleText({ name: "", text: typeof args.instruction === "string" ? args.instruction : "" }).text;
      const when = typeof args.when === "string" ? args.when : "";
      const read = routineWords(instruction, when, { now: deps.now(), timeZone: deps.timeZone() });
      if (!read.ok) {
        return {
          ok: false,
          modelText: "Code couldn't read when the routine runs, so nothing was proposed. The user was asked how often.",
          reply: deps.say("HM-BOT-04.routine.clarify", ctx.userText ?? ""),
        };
      }
      const taint = ctx.session.taint;
      const tainted = taint.length > 0;
      const view = deps.proposals.offer({
        botId: deps.botId, instruction: instruction.trim().replace(/[\s.;:,!¡]+$/u, ""), words: read.words, rule: read.rule, tainted,
        ...(tainted ? { taintKind: taint.at(-1)!.kind } : {}),
      });
      deps.onOffer(view);
      return {
        ok: true,
        modelText: "Showed the user a card with the proposed routine. Nothing was created: the user creates it from the card, or edits it first.",
        reply: deps.say(tainted ? "HM-CHAT-01.routine.offerTainted" : "HM-CHAT-01.routine.offer", ctx.userText ?? ""),
      };
    },
  };
}
