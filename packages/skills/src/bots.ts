import { MAX_BOT_NAME_CHARS, MAX_ROLE_CHARS, parseRoutine, RESERVED_GROUPS, SKILL_GROUPS, skillId, type AgentCard, type JsonSchema, type RoutineParseFailureCode, type RoutineRule, type SkillDef, type SkillGroup } from "@hermit/core";

/**
 * Multi-bot (spec 6.4 "Creating a bot", 6.8): "créame un bot de viajes". The model picks this skill and drafts the
 * bot: its name, its role, the permission groups it needs and the sites it works from. It creates nothing. The runtime
 * keeps the draft as an offer and the chat shows a card code renders from those fields; the bot exists only once the
 * user taps Create (with the fingerprint when the groups need it) or reviews it on HM-BOT-03. It never sets a mode, so
 * a proposal can't choose Don't ask, and it names no connectors.
 */
type Args = { name?: string; role?: string; grants?: SkillGroup[]; sites?: string[] };

/** A proposal lists at most this many sites. */
export const MAX_PROPOSED_SITES = 5;

const args: JsonSchema = {
  type: "object",
  properties: {
    name: { type: "string", description: "The bot's name, short, in the user's language", maxLength: MAX_BOT_NAME_CHARS },
    role: { type: "string", description: "The bot's instructions: what it does and how, in the user's language", maxLength: MAX_ROLE_CHARS },
    // Only groups a bot may hold: a reserved one (no skill carries it yet, and no screen shows it) is never proposed.
    grants: { type: "array", description: "Only the permission groups its job needs", items: { type: "string", enum: SKILL_GROUPS.filter((g) => !RESERVED_GROUPS.includes(g)) }, uniqueItems: true },
    sites: { type: "array", description: "Websites it works from, if any (domains or links)", items: { type: "string", maxLength: 200 }, maxItems: MAX_PROPOSED_SITES },
  },
  required: ["name", "role"],
  additionalProperties: false,
};

export const createBotDef: SkillDef<Args> = {
  id: skillId("create_bot"),
  version: 1,
  // Nothing is created, sent or stored for good: an offer in memory, and a card behind the user's own tap.
  risk: "read",
  producesUntrusted: false,
  // Low, and no group on purpose: only Hermit, the primary bot, holds it.
  tier: "low",
  menuLine: "Propose a new specialist bot when the user asks you to create or set up a bot (\"créame un bot que...\", \"hazme un bot para...\", \"make me a bot that...\"). It only shows a card; nothing is created until the user taps Create.",
  args,
  // Never asked for (a read), so no sheet shows it; the card is drawn from the offer's typed fields.
  describeAction: (a) => ({ title: "Propose a bot", lines: [{ label: "Name", labelKey: "name", value: String(a.name ?? "") }] }),
};

/**
 * Multi-bot wave 2 (#90, spec 6.3, decided in #80): the bus. `message_bot` hands work to another of the user's bots:
 * the model names the bot as the user sees it and writes the request; code resolves the name from the roster, refuses a
 * name that isn't a bot or is the sender itself, runs its checks, and only then writes the task and queues the
 * receiver's alone turn. `reply_to_bot` closes the task the turn was started by, with the result; code binds it to that
 * task, so the model never types an id. Both are in no group, local writes, tier low: while "Bots can message each
 * other" is on, every bot holds them, and they run alone in every mode once code's checks pass.
 */
type MessageArgs = { bot?: string; request?: string };
type ReplyArgs = { result?: string };

/** The longest request or answer a message carries. */
export const MAX_BOT_MESSAGE_CHARS = 1000;

const messageArgs: JsonSchema = {
  type: "object",
  properties: {
    bot: { type: "string", description: "The bot's name, exactly as listed", maxLength: MAX_BOT_NAME_CHARS },
    request: { type: "string", description: "What the bot should do, in the user's language", maxLength: MAX_BOT_MESSAGE_CHARS },
  },
  required: ["bot", "request"],
  additionalProperties: false,
};

const replyArgs: JsonSchema = {
  type: "object",
  properties: {
    result: { type: "string", description: "The answer to the request, in the language it was asked in", maxLength: MAX_BOT_MESSAGE_CHARS },
  },
  required: ["result"],
  additionalProperties: false,
};

const text = (v: unknown) => (typeof v === "string" ? v : "");

export const messageBotDef: SkillDef<MessageArgs> = {
  id: skillId("message_bot"),
  version: 1,
  // A task row and a queued turn on the phone; nothing leaves it.
  risk: "local_write",
  producesUntrusted: false,
  // Low, and no group on purpose: the switch is the permission (#80).
  tier: "low",
  menuLine: "Ask another of the user's bots to work on something. Name the bot exactly as listed and write the request (\"pídele a Viajes que...\", \"dile a Viajes que busque...\", \"ask Viajes to...\", \"have Viajes check...\"). It works on it alone and answers later.",
  args: messageArgs,
  describeAction: (a) => ({
    title: "Send a request to another bot",
    lines: [{ label: "Bot", labelKey: "name", value: text(a.bot) }, { label: "Request", labelKey: "request", value: text(a.request) }],
  }),
};

export const replyToBotDef: SkillDef<ReplyArgs> = {
  id: skillId("reply_to_bot"),
  version: 1,
  risk: "local_write",
  producesUntrusted: false,
  tier: "low",
  menuLine: "Answer the bot that sent you this request, with the result, and close it (\"respóndele con...\", \"reply to it with...\"). Only when another bot asked you something.",
  args: replyArgs,
  describeAction: (a) => ({ title: "Answer the bot that asked", lines: [{ label: "Answer", labelKey: "message", value: text(a.result) }] }),
};

/** A name as one item of the menu line's list: nothing in it can end the item, the list or the line. */
const listItem = (name: string) => name.replace(/[().,;:"«»“”]/g, " ").replace(/\s+/g, " ").trim();

/**
 * message_bot for one turn: its menu line lists the bots the sender can reach, by the names on their Agent Cards, all
 * before the line's first sentence ends (the short menu shows only that part). Code writes it from the cards it is
 * given, never the model, so a bot that isn't on the roster is never named.
 */
export function messageBotFor(cards: readonly Pick<AgentCard, "name">[]): SkillDef<MessageArgs> {
  const names = cards.map((c) => listItem(c.name)).filter(Boolean);
  const first = names[0] ?? "Viajes";
  return {
    ...messageBotDef,
    menuLine: `Ask another of the user's bots to work on something: ${names.join(", ")}. Name the bot exactly as listed and write the request ("pídele a ${first} que...", "dile a ${first} que busque...", "ask ${first} to...", "have ${first} check..."). It works on it alone and answers later.`,
  };
}

/**
 * Multi-bot wave 2 (#98, spec 6.7 and 6.8, decided in #80): `propose_routine`. Asked in its chat for work on a schedule
 * ("revisa los precios cada hora"), a bot proposes a routine for itself: the model gives what to do and the words for
 * when, and nothing else. It creates nothing. Code reads the words with the routine parser, keeps an offer, and the chat
 * shows a card code draws; the routine exists only once the user taps Create. Code sets the bot (the one whose chat it
 * is), so a bot never proposes for another. A read, tier low, in no group: every bot holds it, and only attended turns
 * offer it.
 */
type RoutineArgs = { instruction?: string; when?: string };

/** The longest instruction a proposal carries. */
export const MAX_ROUTINE_INSTRUCTION_CHARS = 300;
/** The longest words for when. */
export const MAX_ROUTINE_WHEN_CHARS = 80;

const routineArgs: JsonSchema = {
  type: "object",
  properties: {
    instruction: { type: "string", description: "What to do each time, in the user's language, without the schedule", maxLength: MAX_ROUTINE_INSTRUCTION_CHARS },
    when: { type: "string", description: "When, in the user's own words (\"cada hora\", \"todos los días a las 8\", \"every morning\")", maxLength: MAX_ROUTINE_WHEN_CHARS },
  },
  required: ["instruction", "when"],
  additionalProperties: false,
};

export const proposeRoutineDef: SkillDef<RoutineArgs> = {
  id: skillId("propose_routine"),
  version: 1,
  // Nothing is created or stored for good: an offer in memory, and a card behind the user's own tap.
  risk: "read",
  producesUntrusted: false,
  // Low, and no group on purpose: every bot holds it for itself (#80).
  tier: "low",
  menuLine: "Propose a routine: work you repeat on a schedule (\"revisa los precios cada hora\", \"todos los días a las 8\", \"every morning\", \"every Friday\"). Give what to do and when. It only shows a card; nothing is created until the user taps Create. Not for one-off reminders.",
  args: routineArgs,
  // Never asked for (a read), so no sheet shows it; the card is drawn from the offer.
  describeAction: (a) => ({ title: "Propose a routine", lines: [{ label: "Routine", labelKey: "request", value: text(a.instruction) }] }),
};

export type RoutineWords =
  | { ok: true; words: string; rule: RoutineRule }
  | { ok: false; code: RoutineParseFailureCode | "no_instruction" };

const oneLine = (s: string) => s.trim().replace(/\s+/g, " ");
const sameRule = (a: RoutineRule, b: RoutineRule) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The routine's words from a proposal: the instruction and the words for when, read by code. The rule comes from the
 * words for when; the routine keeps the instruction followed by them (the store reads its rule from those words again),
 * or the instruction alone when it already says the same. Words it can't read, or that read as another rule once
 * joined, are refused, so the bot asks instead of saving something else.
 */
export function routineWords(instruction: string, when: string, opts?: { now?: number; timeZone?: string }): RoutineWords {
  const what = oneLine(instruction).replace(/[\s.;:,!¡]+$/u, "");
  const at = oneLine(when);
  const parsed = parseRoutine(at, opts);
  if (!parsed.ok) return parsed;
  if (!what) return { ok: false, code: "no_instruction" };
  const own = parseRoutine(what, opts);
  if (own.ok) return sameRule(own.rule, parsed.rule) ? { ok: true, words: what, rule: parsed.rule } : { ok: false, code: "unsupported_combination" };
  const words = `${what} ${at}`;
  const joined = parseRoutine(words, opts);
  if (!joined.ok) return joined;
  return sameRule(joined.rule, parsed.rule) ? { ok: true, words, rule: parsed.rule } : { ok: false, code: "unsupported_combination" };
}
