import { botInput } from "@hermit/agent";
import { parseRoutine, type BotCard, type SessionState, type BotCardsStore, type BotsStore, type RoutinesStore, type SqlPort, type A2aStore, type Task } from "@hermit/core";
import type { BotNews } from "@hermit/night";

/**
 * #100 (spec 6.7, 6.8 and 6.10, decided in #82 points 3 to 5): Hermit reports for all its bots.
 *
 * The report: "¿qué hay de nuevo?" in Hermit's chat keeps today's answer first (the messages catch-up; no router change)
 * and adds a section per bot with news since the user last saw it, built here by code from the bots' records: finished
 * handoffs and routine runs, what waits for the user (suggestions, money and login notes), failed runs and check-ins.
 * Newest first, and one line for the bots with none. With no bot news the answer is exactly today's.
 *
 * Its one model summary is the quarantined reader's (FR-WEB-03): its own call with no skills, no notes and no history,
 * each bot's words wrapped as that bot's own (`botInput`: its id, its own seal), so one bot's text can't pose as another's
 * line, read in a short session tainted with the `bot` kind that lives in memory only. It answers once, quoted and marked on screen; Hermit's chat keeps only code's line
 * (HM-CHAT-01.report.line), never the bots' words or the summary, so the chat stays clean for payments and logins.
 *
 * Check-ins (spec 6.7): a bot not opened in 7 days gets one card, kept until it is answered. Keep resets the clock,
 * Pause pauses its routines, opening the bot answers it, and 3 more days with no answer pause the routines and say so.
 * A check-in never creates or runs anything. Hermit doesn't administer (spec 6.8): it changes another bot's routines only
 * on the user's own tap here.
 *
 * Offers (decided in #82 point 5): code offers once, when a request in Hermit's chat names a schedule the routine parser
 * reads, as a card the user confirms; "No, thanks" is kept per kind of offer, so it never comes back.
 */

/** The words that ask for the report, in Hermit's chat only. "qué hay de nuevo" already routes to read_messages. */
export const REPORT_WORDS = /qu[eé] hay de nuevo|what'?s new/i;
/** When the user last saw the report (epoch ms), in `settings`: news counts from there. */
export const REPORT_SEEN_KEY = "report.seen_at" as const;
/** The kinds of offer, each with its own "No, thanks". */
export type OfferKind = "bot";
export const offerDeclinedKey = (kind: OfferKind) => `offers.declined.${kind}` as const;
/** Set once the offer was made: code offers once (#82 point 5). */
export const offerMadeKey = (kind: OfferKind) => `offers.made.${kind}` as const;

/** The report as Hermit's chat shows it, once, under today's answer. */
export interface BotReportView {
  /** Each bot with news, newest first. */
  news: BotNews[];
  /** The names of the bots with none, for one line. */
  quiet: string[];
  /** The quarantined reader's answer from the bots' words: shown quoted and marked, never kept in the chat. */
  summary?: { answer: string; quotes: string[] };
}

/** A check-in as the report and the briefing show it: idle waits for Keep or Pause; paused says what happened. */
export interface CheckInView {
  botId: string;
  name: string;
  state: "idle" | "paused";
  at: number;
}

export interface ReportDeps {
  sql: SqlPort;
  cards: BotCardsStore;
  store: BotsStore;
  a2a: A2aStore;
  routines: RoutinesStore;
  now(): number;
  newId(): string;
}

/** A bot's latest result, as the briefing quotes it. */
const QUOTE_MAX = 140;

const CHECK_IN_SESSION = "check-in";

const textOf = (task: Task) =>
  task.artifacts.flatMap((a) => a.parts.flatMap((p) => ("text" in p && p.text.trim() ? [p.text.trim()] : []))).join("\n");

const checkInState = (card: BotCard): "idle" | "paused" | undefined =>
  card.kind === "check_in" && (card.fields.state === "idle" || card.fields.state === "paused") ? card.fields.state : undefined;

const cut = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > QUOTE_MAX ? `${flat.slice(0, QUOTE_MAX - 1).trimEnd()}…` : flat;
};

/**
 * The idle rule, run by code (a wake, the report, the check-ins list): marks the routines of bots not opened in 7 days,
 * pauses those with no answer 3 days later, and keeps one card per bot in step with them.
 */
export async function idleCheck(deps: ReportDeps): Promise<void> {
  const now = deps.now();
  const opened = new Map(
    (await deps.sql.query<{ id: string; at: number }>("SELECT id, COALESCE(opened_at, created_at) AS at FROM bots")).map((r) => [r.id, Number(r.at)]),
  );
  const { paused } = await deps.routines.idle(now, (botId) => opened.get(botId) ?? now);
  const marked = new Set(
    (await deps.sql.query<{ bot_id: string }>("SELECT DISTINCT bot_id FROM routines WHERE active = 1 AND check_in_at IS NOT NULL")).map((r) => r.bot_id),
  );
  const open = (await deps.cards.open()).filter((c) => c.kind === "check_in");
  for (const c of open) {
    // Answered (the bot was opened) or ended (paused): the card that asked goes.
    if (checkInState(c) === "idle" && !marked.has(c.botId)) await deps.cards.close(c.id, paused.includes(c.botId) ? "expired" : "done");
  }
  const add = (botId: string, state: "idle" | "paused") =>
    deps.cards.add({ id: deps.newId(), botId, sessionId: CHECK_IN_SESSION, kind: "check_in", fields: { state }, kinds: [] });
  for (const botId of paused) await add(botId, "paused");
  for (const botId of marked) {
    if (!open.some((c) => c.botId === botId && checkInState(c) === "idle" && c.status === "open")) await add(botId, "idle");
  }
}

/** The check-ins waiting now, oldest first, after the idle rule ran. */
export async function listCheckIns(deps: ReportDeps): Promise<CheckInView[]> {
  await idleCheck(deps);
  const names = new Map((await deps.store.list()).map((b) => [b.id, b.name]));
  return (await deps.cards.open()).flatMap((c) => {
    const state = checkInState(c);
    const name = names.get(c.botId);
    return state && name !== undefined ? [{ botId: c.botId, name, state, at: c.createdAt }] : [];
  });
}

async function openIdle(deps: ReportDeps, botId: string): Promise<BotCard | undefined> {
  return (await deps.cards.open(botId)).find((c) => checkInState(c) === "idle");
}

/** Keep: the routines go on, and the clock starts again from now, as if the user had opened the bot. */
export async function keepRoutines(deps: ReportDeps, botId: string): Promise<boolean> {
  const card = await openIdle(deps, botId);
  if (!card) return false;
  await deps.sql.transaction(async (tx) => {
    await tx.exec("UPDATE bots SET opened_at = ? WHERE id = ?", [deps.now(), botId]);
    await tx.exec("UPDATE routines SET check_in_at = NULL WHERE bot_id = ?", [botId]);
  });
  return deps.cards.close(card.id, "done");
}

/** Pause: the bot's active routines stop, the user's own choice; they come back from its settings. */
export async function pauseRoutines(deps: ReportDeps, botId: string): Promise<boolean> {
  const card = await openIdle(deps, botId);
  if (!card) return false;
  for (const r of await deps.routines.list(botId)) if (r.active) await deps.routines.setActive(r.id, false);
  return deps.cards.close(card.id, "done");
}

/**
 * Each bot's news since `since`, from the records, newest first; and the bots with none. Undefined when the user has no
 * bots. `words` holds each bot's latest result, its own words, for the reader only.
 */
export async function collectNews(deps: ReportDeps, since: number): Promise<{ news: BotNews[]; quiet: string[]; words: Array<{ botId: string; name: string; text: string }> } | undefined> {
  const bots = (await deps.store.list()).filter((b) => !b.primary);
  if (!bots.length) return undefined;
  const tasks = await deps.sql.query<{ id: string; bot: string; at: number }>(
    "SELECT id, receiver_bot_id AS bot, updated_at AS at FROM a2a_tasks WHERE state = 'TASK_STATE_COMPLETED' AND updated_at > ? ORDER BY updated_at DESC, rowid DESC",
    [since],
  );
  const runs = await deps.sql.query<{ bot: string; state: string; changed: number; at: number }>(
    `SELECT bot_id AS bot, state, changed, COALESCE(ended_at, started_at) AS at FROM routine_runs
     WHERE test = 0 AND state <> 'running' AND COALESCE(ended_at, started_at) > ? ORDER BY at DESC, rowid DESC`,
    [since],
  );
  const cards = await deps.cards.open();
  const news: BotNews[] = [];
  const quiet: string[] = [];
  const words: Array<{ botId: string; name: string; text: string }> = [];
  for (const bot of bots) {
    const mine = tasks.filter((t) => t.bot === bot.id);
    const done = runs.filter((r) => r.bot === bot.id && r.state === "done" && Number(r.changed) === 1);
    const failed = runs.filter((r) => r.bot === bot.id && r.state === "failed").map((r) => Number(r.at));
    const open = cards.filter((c) => c.botId === bot.id);
    const pending = open.filter((c) => c.kind === "suggestion").length;
    const money = open.some((c) => c.kind === "money_note");
    const login = open.some((c) => c.kind === "login_note");
    const checkIn = open.map(checkInState).find((s) => s !== undefined);
    const results = mine.length + done.length;
    if (!results && !pending && !money && !login && !failed.length && !checkIn) {
      quiet.push(bot.name);
      continue;
    }
    let quote: string | undefined;
    for (const t of mine) {
      const task = await deps.a2a.get(t.id);
      const text = task ? textOf(task) : "";
      if (text) {
        quote = cut(text);
        words.push({ botId: bot.id, name: bot.name, text });
        break;
      }
    }
    const at = Math.max(
      ...mine.map((t) => Number(t.at)), ...done.map((r) => Number(r.at)), ...failed,
      ...open.filter((c) => c.kind === "suggestion" || c.kind === "money_note" || c.kind === "login_note" || checkInState(c)).map((c) => c.createdAt),
    );
    news.push({ botId: bot.id, name: bot.name, at, results, pending, money, login, failed, ...(checkIn ? { checkIn } : {}), ...(quote ? { quote } : {}) });
  }
  news.sort((a, b) => b.at - a.at);
  return { news, quiet, words };
}

export interface BuildReportDeps extends ReportDeps {
  get(key: typeof REPORT_SEEN_KEY): Promise<string | undefined>;
  set(key: typeof REPORT_SEEN_KEY, value: string): Promise<void>;
  /**
   * The quarantined reader, on the bots' words already wrapped, each block as its bot's own, with the user's own
   * question; `session` is the short in-memory session tainted with each bot read.
   */
  summarize(untrusted: string, question: string, session: SessionState): Promise<{ answer: string; quotes: string[] } | undefined>;
}

/** The report for the user's `question`, or undefined when no bot has news (the answer is then exactly today's). */
export async function buildReport(deps: BuildReportDeps, question: string): Promise<BotReportView | undefined> {
  await idleCheck(deps);
  const seen = Number(await deps.get(REPORT_SEEN_KEY));
  const collected = await collectNews(deps, Number.isFinite(seen) ? seen : 0);
  if (!collected?.news.length) return undefined;
  const { news, quiet, words } = collected;
  let summary: BotReportView["summary"];
  if (words.length) {
    // Code's header names each bot outside its words; each block has that bot's id and a seal of its own.
    const wrapped = words.map((w) => ({ name: w.name, ...botInput({ botId: w.botId, text: w.text, seal: deps.newId(), at: deps.now() }) }));
    const session: SessionState = { id: `report-${deps.newId()}`, taint: wrapped.map((x) => x.taint), unattended: true };
    const untrusted = wrapped.map((x) => `${x.name}:\n${x.text}`).join("\n\n");
    const read = await deps.summarize(untrusted, question, session).catch(() => undefined);
    if (read) summary = { answer: read.answer, quotes: read.quotes };
  }
  await deps.set(REPORT_SEEN_KEY, String(deps.now()));
  // A pause the report said is said: its card goes.
  for (const c of await deps.cards.open()) if (checkInState(c) === "paused") await deps.cards.close(c.id, "done");
  return { news, quiet, ...(summary ? { summary } : {}) };
}

/** Whether a request in Hermit's chat gets the offer of a bot: a schedule code reads, and no "No, thanks" before. */
export async function offersBot(words: string, deps: {
  get(key: ReturnType<typeof offerDeclinedKey> | ReturnType<typeof offerMadeKey>): Promise<string | undefined>;
  set(key: ReturnType<typeof offerMadeKey>, value: string): Promise<void>;
  now(): number;
  timeZone: string;
}): Promise<boolean> {
  if (!parseRoutine(words, { now: deps.now(), timeZone: deps.timeZone }).ok) return false;
  if ((await deps.get(offerDeclinedKey("bot"))) === "1" || (await deps.get(offerMadeKey("bot"))) === "1") return false;
  await deps.set(offerMadeKey("bot"), "1");
  return true;
}
