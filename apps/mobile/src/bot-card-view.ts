// HM-BOT-02's cards (#92): what a bot couldn't do alone, in its chat. Code's words only, from packages/copy: the bot's
// name, the skill's name and the reason it waits; never the arguments or the bot's words, which the sheet shows on
// Review. A money or login note has no button that pays or logs in: tapping it opens a new chat with that bot.
import type { BotCardView, CardReview } from "@hermit/runtime";
import { skillName } from "./skill-names.ts";

export type CardLine =
  | { kind: "suggestion"; id: string; titleKey: string; vars: { name: string }; skillKey: string; whyKey: string; reviewKey: string; dismissKey: string; tainted: boolean }
  | { kind: "note"; id: string; textKey: string; vars: { name: string }; icon: "wallet" | "log-in" };

/** A card this row draws: a result card has its own row (ResultCards). */
export type ActionCardView = Exclude<BotCardView, { kind: "result" }>;

export function cardLine(card: ActionCardView, name: string): CardLine {
  if (card.kind === "suggestion") {
    return {
      kind: "suggestion", id: card.id, titleKey: "HM-BOT-02.suggestion.title", vars: { name }, skillKey: skillName(card.skill),
      whyKey: "HM-BOT-02.suggestion.why", reviewKey: "HM-BOT-02.suggestion.review", dismissKey: "HM-BOT-02.suggestion.dismiss", tainted: card.tainted,
    };
  }
  const pay = card.kind === "money_note";
  return { kind: "note", id: card.id, textKey: pay ? "HM-BOT-02.moneyNote.pay" : "HM-BOT-02.moneyNote.login", vars: { name }, icon: pay ? "wallet" : "log-in" };
}

/** What the chat says after Review, if anything: a refusal in code's words, a run that failed. Done and declined say nothing. */
export function reviewNoteKey(outcome: CardReview): string | undefined {
  if (outcome === "refused" || outcome === "gone") return "HM-BOT-02.suggestion.gone";
  if (outcome === "failed") return "HM-BOT-02.suggestion.failed";
  return undefined;
}
