import type { Bot, BotCardKind, BotCardsStore, NotifierPort } from "@hermit/core";

/**
 * #102 (spec 6.9, HM-BOT-04): a bot with Notifications on posts a local notification when it has a new result or needs
 * the user's OK. The words are code's only: the copy key and the bot's name (the user's own label for it). Never the
 * bot's words, a card's fields or a page's text, so nothing anyone else wrote reaches the lock screen. Local only:
 * through the phone's NotifierPort, never a server.
 */

export type BotNotice = "needs_ok" | "result";

export const NOTICE_KEYS: Readonly<Record<BotNotice, string>> = {
  needs_ok: "HM-BOT-04.notice.needsOk",
  result: "HM-BOT-04.notice.result",
};

/** What a new card tells the user, if anything: a card that waits for them, or a result. */
export function noticeFor(kind: BotCardKind): BotNotice | undefined {
  if (kind === "suggestion" || kind === "money_note" || kind === "login_note") return "needs_ok";
  if (kind === "result") return "result";
  return undefined;
}

export interface BotNoticeDeps {
  bot(id: string): Promise<Bot | undefined>;
  notifier: NotifierPort;
  /** The copy, in the app's language. */
  say(key: string, vars: Record<string, string>): string;
  now(): number;
}

/**
 * The cards store, posting a notice for each new card that warrants one. One notice per bot and kind: a newer one
 * replaces the one before (the same id). A notice that fails never fails the turn that wrote the card.
 */
export function withNotices(cards: BotCardsStore, deps: BotNoticeDeps): BotCardsStore {
  return {
    ...cards,
    async add(card) {
      const made = await cards.add(card);
      const notice = noticeFor(made.kind);
      if (notice) {
        try {
          const bot = await deps.bot(made.botId);
          if (bot?.notify) {
            await deps.notifier.schedule({ id: `bot-${bot.id}-${notice === "needs_ok" ? "needs-ok" : "result"}`, at: deps.now(), title: deps.say(NOTICE_KEYS[notice], { name: bot.name }) });
          }
        } catch {
          // Best effort: the card is kept and the row shows it either way.
        }
      }
      return made;
    },
  };
}
