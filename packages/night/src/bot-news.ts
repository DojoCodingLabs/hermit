/**
 * #100 (spec 6.7 and 6.8): what one bot has new, for Hermit's report and the morning briefing. Built by code from the
 * bots' records (finished handoffs, routine runs, open cards, the idle check-in), never by a model, and never by running a
 * bot. Every field is code's: counts, times and states. The one exception is `quote`, the bot's own words from its latest
 * result, which the briefing shows only in quotes, marked as other people's text.
 */
export interface BotNews {
  botId: string;
  /** The user's own label for the bot, from the roster. */
  name: string;
  /** The newest thing in it: what the list is sorted by, newest first. */
  at: number;
  /** Finished handoffs and routine runs that found something, since the last report or briefing. */
  results: number;
  /** Suggestions waiting for the user's OK. */
  pending: number;
  /** A money note waits: the bot wanted to pay (Q206). */
  money: boolean;
  /** A login note waits. */
  login: boolean;
  /** When runs failed since, newest first. */
  failed: number[];
  /** idle: not opened in 7 days, its routines wait for Keep or Pause. paused: no answer in 3 more days paused them. */
  checkIn?: "idle" | "paused";
  /** The bot's own words, its latest result, cut short. Other people's text: shown quoted, never acted on. */
  quote?: string;
}

/** A line of a bot's news: a copy key and its values. `at` is a time for the screen to word as `{time}`. */
export interface BotNewsLine {
  key: string;
  vars: Record<string, string>;
  at?: number;
}

/** The lines code writes for one bot's news, in a fixed order: results, what waits, notes, failures, the check-in. */
export function botNewsLines(n: BotNews): BotNewsLine[] {
  const lines: BotNewsLine[] = [];
  if (n.results > 0) {
    lines.push(n.results === 1 ? { key: "HM-CHAT-01.report.results.one", vars: {} } : { key: "HM-CHAT-01.report.results", vars: { count: String(n.results) } });
  }
  if (n.pending > 0) {
    lines.push(n.pending === 1 ? { key: "HM-CHAT-01.report.pending.one", vars: {} } : { key: "HM-CHAT-01.report.pending", vars: { count: String(n.pending) } });
  }
  if (n.money) lines.push({ key: "HM-BOT-02.moneyNote.pay", vars: { name: n.name } });
  if (n.login) lines.push({ key: "HM-BOT-02.moneyNote.login", vars: { name: n.name } });
  const failed = n.failed[0];
  if (failed !== undefined) lines.push({ key: "HM-CHAT-01.report.failed", vars: { name: n.name }, at: failed });
  if (n.checkIn) lines.push({ key: n.checkIn === "idle" ? "HM-CHAT-01.checkin.idle" : "HM-CHAT-01.checkin.paused", vars: { name: n.name } });
  return lines;
}

/** Whether a stored value is a bot's news as this version writes it (a briefing saved by another build may differ). */
export function isBotNews(v: unknown): v is BotNews {
  const n = v as Partial<BotNews> | null;
  return n !== null && typeof n === "object" && typeof n.botId === "string" && typeof n.name === "string" && typeof n.at === "number"
    && typeof n.results === "number" && typeof n.pending === "number" && Array.isArray(n.failed);
}
