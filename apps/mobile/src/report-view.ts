// #100 (spec 6.8, decided in #82): Hermit's report on its bots and the briefing's bot sections, in code's words from
// packages/copy. Each bot's news is counts, times and states; a bot's own words never appear here. The report's one
// summary is the quarantined reader's, shown quoted with code's mark under it, never as Hermit's own words.
import type { BotNews, BotNewsLine } from "@hermit/night";
import { botNewsLines } from "@hermit/night";
import type { BotReportView } from "@hermit/runtime";
import { quoted, timeOf } from "./format.ts";
import { timeWords } from "./result-card-view.ts";

type Translate = (key: string, vars?: Record<string, string>) => string;

/**
 * One line of a bot's news, a time in it worded in the locale. A clock that ends in a period ("6:00 p.m.") before the
 * sentence's own keeps one.
 */
export function newsLineText(line: BotNewsLine, t: Translate, locale: string): string {
  return t(line.key, line.at !== undefined ? { ...line.vars, time: timeOf(line.at, locale) } : line.vars).replace(/\.\.$/, ".");
}

export interface NewsSectionLines {
  botId: string;
  /** The bot and when its newest news came. */
  head: string;
  lines: string[];
  /** Its own chat, where its words are. */
  open: string;
  /** The idle check-in's two answers, while it waits. */
  checkIn?: { keep: string; pause: string };
}

/** `openKey`: the report's link, or the briefing's (HM-NIGHT-02.botOpen). */
export function newsSection(n: BotNews, t: Translate, now: number, locale: string, openKey = "HM-CHAT-01.report.open"): NewsSectionLines {
  return {
    botId: n.botId,
    head: t("HM-BOT-02.result.at", { name: n.name, time: timeWords(n.at, now, locale, t) }),
    lines: botNewsLines(n).map((l) => newsLineText(l, t, locale)),
    open: t(openKey, { name: n.name }),
    ...(n.checkIn === "idle" ? { checkIn: { keep: t("HM-CHAT-01.checkin.keep"), pause: t("HM-CHAT-01.checkin.pause") } } : {}),
  };
}

export interface ReportLines {
  title: string;
  sections: NewsSectionLines[];
  /** One line naming the bots with no news. */
  quiet?: string;
  summary?: { text: string; marked: string };
}

export function reportLines(r: BotReportView, t: Translate, now: number, locale: string): ReportLines {
  return {
    title: t("HM-CHAT-01.report.title"),
    sections: r.news.map((n) => newsSection(n, t, now, locale)),
    ...(r.quiet.length ? { quiet: t("HM-CHAT-01.report.none", { names: r.quiet.join(", ") }) } : {}),
    ...(r.summary ? { summary: { text: quoted(r.summary.answer), marked: t("HM-CHAT-01.report.summaryMarked") } } : {}),
  };
}

/** The offer of a bot, in code's words. */
export function offerLines(t: Translate): { text: string; yes: string; no: string } {
  return { text: t("HM-CHAT-01.checkin.offer"), yes: t("HM-CHAT-01.checkin.offerYes"), no: t("HM-CHAT-01.checkin.noThanks") };
}
