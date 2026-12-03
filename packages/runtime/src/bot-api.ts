import type { Bot, BotLook, BotSources, ChatSummary, MemoryCursor, MemoryPage, PermissionMode, Routine, RoutineRule, RoutineRun, SkillGroup, TaintSource } from "@hermit/core";

/** Multi-bot contracts (wave 1): what the app calls on the runtime. `Hermit` itself extends HermitBotsApi. */

/** Queue priority: the user's own turn, then a reply the user waits for, then handoffs, then routines. */
export type RunPriority = "user" | "reply" | "handoff" | "routine";
export const RUN_PRIORITIES: readonly RunPriority[] = ["user", "reply", "handoff", "routine"];

/** One prompt-cache key per bot. */
export const cacheKeyFor = (botId: string) => `hermit-v1:${botId}`;

/** Don't ask takes this typed word: "entiendo" or "i understand", trimmed, any case, a trailing . or ! ignored. */
export function typedWordOk(typed: string): boolean {
  const word = typed.trim().toLowerCase().replace(/[.!]+$/, "").trim();
  return word === "entiendo" || word === "i understand";
}

export interface NewBot { name: string; role: string; look?: BotLook; grants: SkillGroup[]; sources: BotSources; mode: PermissionMode | null }
/** #102: `notify` is HM-BOT-04's Notifications switch (Hermit's too). */
export type BotPatch = Partial<Pick<NewBot, "name" | "role" | "look" | "grants" | "sources">> & { notify?: boolean };
/**
 * #102 (spec 6.9): a row's status, from code, most pressing first: needs your OK while a card waits for the user, a new
 * result not read yet, working while an alone turn of the bot runs.
 */
export type RosterStatus = "needs_ok" | "new_result" | "working";
export const ROSTER_STATUSES: readonly RosterStatus[] = ["needs_ok", "new_result", "working"];
export interface RosterRow {
  bot: Bot; mode: PermissionMode; lastAt: number; preview?: { who: "user" | "bot"; text: string };
  status?: RosterStatus;
  /** #102: the bot's words and results in its chats since each was last read. */
  unread: number;
}
export interface Roster { rows: RosterRow[]; hidden: RosterRow[] }
export interface BotProposalView {
  offerId: string; name: string; role: string; look: BotLook; grants: SkillGroup[]; sources: BotSources;
  tainted: boolean; needsFingerprint: boolean;
  /** The mode the new bot will run in: a proposal never sets its own, so it inherits the global one as it is at the offer. */
  mode: PermissionMode;
}

export const BOT_REFUSALS = [
  "not_found", "primary", "busy", "too_many_bots", "too_many_pins", "name_empty", "name_too_long",
  "role_too_long", "bad_site", "reserved_group", "fingerprint_declined", "word_mismatch", "offer_gone", "needs_review",
] as const;
export type BotRefusal = (typeof BOT_REFUSALS)[number];
export type BotChange = { kind: "done"; bot: Bot } | { kind: "refused"; reason: BotRefusal };
export type BotReset = { kind: "done"; sessionId: string } | { kind: "refused"; reason: "busy" | "not_found" };

/** Routines (#97): what HM-BOT-03 and HM-BOT-04 show of one. `lastRun` is the newest run that ended, a test included. */
export interface RoutineView extends Routine { lastRun?: RoutineRun }
export const ROUTINE_REFUSALS = ["not_found", "too_many_routines", "cant_parse", "busy", "offer_gone", "needs_review"] as const;
export type RoutineRefusal = (typeof ROUTINE_REFUSALS)[number];
export type RoutineChange = { kind: "done"; routine: RoutineView } | { kind: "refused"; reason: RoutineRefusal };
/** The words read back before they are saved: the rule and around when it would run next. */
export type RoutinePreview = { kind: "ok"; rule: RoutineRule; nextAt: number } | { kind: "refused"; reason: "cant_parse" };
/**
 * #98: a routine a bot proposed in its chat, as the card shows it. Code read `words` into `rule`; `instruction` is the
 * model's, quoted on the card, never the app's own words. `botId` is the bot whose chat it was, set by code. Drafted after
 * reading others' text, `tainted`: its card offers only Review, and nothing is saved until the user confirms the words
 * on the edit screen (#80 point 6, ruling R6).
 */
export interface RoutineProposalView {
  offerId: string; botId: string; instruction: string; words: string; rule: RoutineRule;
  /** UTC ms, said as "around" (Q202). */
  nextAt: number;
  tainted: boolean;
  /** What tainted it. */
  taintKind?: TaintSource["kind"];
}
/** Why a run failed, as codes the screens word (HM-BOT-04.routineReason.*). */
export const ROUTINE_RUN_REASONS = ["budget", "stopped", "needs_user", "model_error", "repair_failed", "max_steps", "error"] as const;
export type RoutineRunReason = (typeof ROUTINE_RUN_REASONS)[number];
export type RoutineTest = { kind: "done"; run: RoutineRun } | { kind: "refused"; reason: "not_found" | "busy" };

export interface HermitBots {
  roster(opts?: { query?: string }): Promise<Roster>;
  get(id: string): Promise<Bot | undefined>;
  chats(botId: string): Promise<ChatSummary[]>;
  proposal(offerId: string): BotProposalView | undefined;
  create(input: NewBot, opts?: { offerId?: string; reviewed?: boolean; typed?: string }): Promise<BotChange>;
  update(id: string, patch: BotPatch): Promise<BotChange>;
  duplicate(id: string): Promise<BotChange>;
  pin(id: string, pinned: boolean): Promise<BotChange>;
  hide(id: string, hidden: boolean): Promise<BotChange>;
  /** #102: Mark as read, from the roster's long press: every chat of the bot, read now. */
  markRead(id: string): Promise<BotChange>;
  /** #102: the chat screen shows `sessionId`, the bot's: read now, and the bot opened now (the idle check, spec 6.7). */
  seen(id: string, sessionId: string): Promise<boolean>;
  reset(id: string): Promise<BotReset>;
  remove(id: string): Promise<BotChange>;
  notes(id: string, opts?: { query?: string; after?: MemoryCursor }): Promise<MemoryPage>;
  shareNote(id: string, noteId: number): Promise<boolean>;
  deleteNote(id: string, noteId: number): Promise<boolean>;
  /** A bot's routines, oldest first. */
  routines(botId: string): Promise<RoutineView[]>;
  /** Reads the words in code, saving nothing. */
  previewRoutine(words: string): RoutinePreview;
  /** Words the user typed: they count as the user's own (spec 7). */
  addRoutine(botId: string, words: string): Promise<RoutineChange>;
  updateRoutine(id: string, words: string): Promise<RoutineChange>;
  setRoutineActive(id: string, active: boolean): Promise<RoutineChange>;
  removeRoutine(id: string): Promise<RoutineChange>;
  /** #98: a bot's routine offer while it lasts. */
  routineProposal(offerId: string): RoutineProposalView | undefined;
  /**
   * #98: the card's Create, or the edit screen's save (`reviewed`, with the user's `words`). The offer's own words are
   * stored as confirmed, words the user changed as typed. A tainted offer is saved only once reviewed (#80 point 6,
   * ruling R6): Create alone is refused as `needs_review`. One use per offer.
   */
  createRoutine(offerId: string, opts?: { words?: string; reviewed?: boolean }): Promise<RoutineChange>;
  /** Runs it once now, alone, as a wake would (#83 point 6); one test at a time. */
  testRoutine(id: string): Promise<RoutineTest>;
  /** Newest first, the latest 20. */
  routineRuns(id: string): Promise<RoutineRun[]>;
}

/**
 * #92 (spec 6.4, Q206): a card in a bot's chat, as the screens show it. Code's facts only: the skill a suggestion would
 * run (named by the app's copy), whether the run that made it had read others' text, and when; a money or login note
 * says only which it is. Never the arguments, never the bot's words.
 */
export type BotCardView =
  | { id: string; botId: string; kind: "suggestion"; skill: string; tainted: boolean; createdAt: number }
  | { id: string; botId: string; kind: "money_note" | "login_note"; createdAt: number }
  /**
   * #94: another bot's result, in the chat of the bot that asked: the bot that answered (`name` from the roster), done
   * or failed, how many results, and when it ended. Never its words; `readable` when Hermit can read them on request.
   */
  | { id: string; botId: string; kind: "result"; fromBotId: string; name: string; status: "done" | "failed"; count: number; at: number; readable: boolean; createdAt: number };
/**
 * Review's outcome. done: approved and it ran. declined: not approved (the card stays). refused: it can't be done
 * anymore (its arguments changed, the bot lost the permission, or the rules block it now), nothing ran. failed: it ran
 * and failed. gone: already acted on or dismissed. busy: another card's sheet is open.
 */
export type CardReview = "done" | "declined" | "refused" | "failed" | "gone" | "busy";
export interface HermitCards {
  /** Open cards, oldest first: one bot's for its chat, or every bot's for Hermit's report. */
  list(botId?: string): Promise<BotCardView[]>;
  /** A suggestion through the normal sheet, in the user's own turn; one sheet at a time. A note never runs anything. */
  review(cardId: string): Promise<CardReview>;
  dismiss(cardId: string): Promise<boolean>;
  /** A money or login note: closes it and starts a new chat with its bot, where the user asks in their own words. */
  openNote(cardId: string): Promise<{ kind: "opened"; sessionId: string } | { kind: "gone" }>;
  /**
   * #94: the user asked Hermit about a result card in `sessionId`'s chat. An answer-only turn reads it; the chat keeps
   * only code's line, and the card closes.
   */
  read(cardId: string, sessionId: string, question?: string): Promise<ResultRead>;
  /** #94: the results a bot wrote for others, newest first, for its own chat, quoted and marked as its own. */
  posted(botId: string): Promise<PostedResultView[]>;
  /** #93: the folded handoff lines in `botId`'s chat `sessionId`, oldest first. Never part of any chat's history. */
  folds(botId: string, sessionId: string): Promise<HandoffFoldView[]>;
  /** #93: a folded line, opened: its chain's messages in order, each with the bot that wrote it. */
  thread(cardId: string): Promise<HandoffThreadView | undefined>;
}

/** #93: a chain's state as its line says it. waiting: code holds it for a budget that comes back tomorrow. */
export type HandoffFoldState = "working" | "done" | "failed" | "waiting";

/**
 * #93: one chain of handoffs, folded into one line of a bot's chat: the other bot (`name` from the roster), how many
 * messages, the state and when it last changed. Code's facts only.
 */
export interface HandoffFoldView {
  id: string;
  /** The bot whose chat shows it. */
  botId: string;
  contextId: string;
  otherBotId: string;
  name: string;
  count: number;
  state: HandoffFoldState;
  at: number;
}

/** #93: a folded line, opened. `own`: written by the bot whose chat it is; every other message is another bot's words. */
export interface HandoffThreadView {
  id: string;
  botId: string;
  /** The other bot of the line. */
  name: string;
  state: HandoffFoldState;
  messages: Array<{ id: string; botId: string; by: string; own: boolean; text: string; at: number }>;
}

/** A result a bot wrote, shown only in its own chat, quoted and marked as its own. */
export interface PostedResultView {
  /** The task's id. */
  id: string;
  /** The bot that wrote it. */
  by: string;
  /** The bot it answered. */
  forName: string;
  at: number;
  /** The bot's own words. */
  text: string;
}

/**
 * Reading a result. read: `answer` is the reading turn's words, drawn from `from`'s result, for the chat to show once,
 * marked as such; the chat keeps `line` (code's) in its place. refused: not_found (no such open card in this chat, or its
 * task is gone), not_readable (it failed, or holds no words), no_answer (the reading turn gave no answer; the card stays).
 */
export type ResultRead =
  | { kind: "read"; answer: string; from: string; line: string }
  | { kind: "refused"; reason: "not_found" | "not_readable" | "no_answer" };

export type ModeChange = "set" | "word_mismatch" | "fingerprint_declined" | "not_found";
export interface HermitModes {
  global(): Promise<PermissionMode>;
  /** Its own, else the global. */
  of(botId: string): Promise<PermissionMode>;
  setGlobal(mode: PermissionMode, proof?: { typed: string }): Promise<ModeChange>;
  setBot(botId: string, mode: PermissionMode | null, proof?: { typed: string }): Promise<ModeChange>;
}

/**
 * #95 (spec 6.1, HM-BOT-05): a group chat as the screens show it. `members` are the bots in it now, in the order picked;
 * `tooFew` once deletes left it with fewer than 2, when it says so and starts no turn. `tainted`: a second bot has spoken.
 */
export interface GroupView {
  id: string;
  name: string;
  members: Bot[];
  sessionId: string;
  tooFew: boolean;
  tainted: boolean;
  lastAt: number;
  /** The newest words in its chat, the user's or a member's (`botId`); never a code-written line. */
  preview?: { who: "user" | "bot"; botId?: string; text: string };
}
export type GroupRefusal = "too_few" | "too_many" | "not_found";
export type GroupChange = { kind: "done"; group: GroupView } | { kind: "refused"; reason: GroupRefusal };
/**
 * A code-written line in a group's chat (HM-BOT-05.line.*), with the bots it names. askedInChat: a step waits for the
 * user's OK as a card in that bot's own chat. noteInChat: a payment or a login, the note in its chat. notAsked: named
 * after the first two, so not asked. nameOne: no name and the hints matched none or more than one member. failed: the
 * bot's turn ended without an answer.
 */
export const GROUP_LINES = ["askedInChat", "noteInChat", "notAsked", "nameOne", "failed"] as const;
export type GroupLine = (typeof GROUP_LINES)[number];
/** One entry of a group's chat: the user's words, a member's answer (its own words), or code's line. */
export type GroupEntry =
  | { kind: "user"; text: string; at: number }
  | { kind: "reply"; botId: string; text: string; cut?: true; at: number }
  | { kind: "line"; line: GroupLine; botIds: string[]; at: number };
/** busy: a message to this group is still being answered. */
export type GroupSend = { kind: "done"; entries: GroupEntry[] } | { kind: "refused"; reason: "not_found" | "too_few" | "busy" };
export interface HermitGroups {
  /** Oldest first: the roster lists them after the bots. */
  list(opts?: { query?: string }): Promise<GroupView[]>;
  get(id: string): Promise<GroupView | undefined>;
  /** 2 to 6 existing bots, Hermit included or not; an empty name becomes the members' names. */
  create(input: { name?: string; botIds: string[] }): Promise<GroupChange>;
  /** False while a message to it is being answered. */
  remove(id: string): Promise<boolean>;
  /** Oldest first. */
  transcript(id: string): Promise<GroupEntry[]>;
  /**
   * The user's words to the group. The bots named answer (the first two), or the one the hints match; each answer is
   * that bot's own turn. Returns what this message added. It runs on if the screen is left (EC-BOT-11).
   */
  send(id: string, text: string, live?: { onEvent?(e: { kind: "answering"; botId: string }): void }): Promise<GroupSend>;
}

export interface HermitBotsApi {
  bots: HermitBots;
  /** #95: group chats. */
  groups: HermitGroups;
  modes: HermitModes;
  /** #92: the cards in bots' chats. */
  cards: HermitCards;
  startSession(opts?: { attended?: boolean; botId?: string }): Promise<string>;
  /** Hermit's when absent. */
  resumeSession(botId?: string): Promise<string>;
  newChat(botId: string): Promise<string>;
  clearConversation(botId?: string): Promise<string>;
}

/** The fingerprint. */
export interface BotPorts { confirm(prompt: string): Promise<boolean> }
