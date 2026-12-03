// HM-BOT-02's result cards (#94, decided in #82): code's facts only (the bot, the time, the status, a count), all in
// code's words from packages/copy. A bot's own words appear only in its own chat, quoted and marked as its own; the
// answer Hermit drew from a result is quoted and marked as drawn from it, never shown as Hermit's own reply.
import type { BotCardView, PostedResultView, ResultRead } from "@hermit/runtime";
import { quoted, timeOf, when } from "./format.ts";

type Translate = (key: string, vars?: Record<string, string>) => string;
export type ResultCardView = Extract<BotCardView, { kind: "result" }>;

/** The clock for a result from today ("6:00 p.m."), else the day with it ("Ayer, 6:00 p.m."). */
export function timeWords(at: number, now: number, locale: string, t: Translate): string {
  const w = when(at, now, locale);
  return w.key === "common.when.now" || w.key === "common.when.minutes" || w.key === "common.when.today" ? timeOf(at, locale) : t(w.key, w.vars);
}

export interface ResultCardLines {
  title: string;
  at: string;
  status: string;
  /** The bot's own chat, where its words are. */
  open: string;
  dismiss: string;
  /** Only for a result Hermit can read when asked. */
  read?: string;
}

export function resultCardLines(card: ResultCardView, t: Translate, now: number, locale: string): ResultCardLines {
  const name = card.name;
  const status = card.status === "failed" ? t("HM-BOT-02.result.failed")
    : card.count === 1 ? t("HM-BOT-02.result.count.one")
    : t("HM-BOT-02.result.count.many", { count: String(card.count) });
  return {
    title: t("HM-BOT-02.result.title", { name }),
    at: t("HM-BOT-02.result.at", { name, time: timeWords(card.at, now, locale, t) }),
    status,
    open: t("HM-BOT-02.result.open", { name }),
    dismiss: t("HM-BOT-02.result.dismiss"),
    ...(card.readable ? { read: t("HM-BOT-02.result.read") } : {}),
  };
}

/** A result the bot wrote, in its own chat: for whom and when, its words quoted, and code's mark under them. */
export function postedLines(p: PostedResultView, t: Translate, now: number, locale: string): { to: string; text: string; marked: string } {
  return {
    to: t("HM-BOT-02.result.for", { name: p.forName, time: timeWords(p.at, now, locale, t) }),
    text: quoted(p.text),
    marked: t("HM-BOT-02.result.marked", { name: p.by }),
  };
}

/** The answer a read drew from a result: quoted, with code's mark naming whose result it came from. */
export function answerLines(read: { answer: string; from: string }, t: Translate): { text: string; marked: string } {
  return { text: quoted(read.answer), marked: t("HM-BOT-02.result.answerMarked", { name: read.from }) };
}

/** What the chat says when a read was refused: that it couldn't read it, in code's words. */
export function readNoteKey(_reason: Extract<ResultRead, { kind: "refused" }>["reason"]): string {
  return "HM-BOT-02.result.readFailed";
}
