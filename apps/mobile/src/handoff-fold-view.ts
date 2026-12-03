// HM-BOT-02's folded handoffs (#93, spec 6.3 and 6.9): a chain of handoffs as one line of code's words (the other bot,
// how many messages, the state, the time), and the chain opened in a sheet. Every bot's words there are quoted under
// the name of the bot that wrote them; another bot's words are marked as never taken as the user's order (rule 7).
import type { HandoffFoldState, HandoffFoldView, HandoffThreadView } from "@hermit/runtime";
import { quoted } from "./format.ts";
import { timeWords } from "./result-card-view.ts";

type Translate = (key: string, vars?: Record<string, string>) => string;

export interface FoldLine {
  title: string;
  status: string;
  at: string;
  /** What TalkBack reads for the whole line, as one item. */
  a11y: string;
}

const STATUS_KEYS: Readonly<Record<HandoffFoldState, string>> = {
  working: "HM-BOT-02.handoff.working",
  done: "HM-BOT-02.handoff.done",
  failed: "HM-BOT-02.handoff.failed",
  waiting: "HM-BOT-02.handoff.waiting",
};

export function foldLine(fold: HandoffFoldView, t: Translate, now: number, locale: string): FoldLine {
  const name = fold.name;
  const title = fold.count === 1 ? t("HM-BOT-02.handoff.folded.one", { name }) : t("HM-BOT-02.handoff.folded", { count: String(fold.count), name });
  const status = t(STATUS_KEYS[fold.state], { name });
  const at = timeWords(fold.at, now, locale, t);
  return { title, status, at, a11y: [title, status, at].join(". ") };
}

export interface ThreadLines {
  title: string;
  messages: Array<{ id: string; by: string; at: string; text: string; marked?: string }>;
}

/** The chain, opened: each message under the bot that wrote it, quoted; another bot's marked as that bot's. */
export function threadLines(thread: HandoffThreadView, t: Translate, now: number, locale: string): ThreadLines {
  return {
    title: t("HM-BOT-02.handoff.threadTitle", { name: thread.name }),
    messages: thread.messages.map((m) => ({
      id: m.id, by: m.by, at: timeWords(m.at, now, locale, t), text: quoted(m.text),
      ...(m.own ? {} : { marked: t("HM-BOT-02.handoff.quoted", { name: m.by }) }),
    })),
  };
}
