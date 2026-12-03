import { botInput } from "@hermit/agent";
import {
  GroupError, type Bot, type BotsStore, type GroupsStore, type GroupTurn, type Msg, type Sessions, type SkillDef, type TaintSource,
} from "@hermit/core";
import { planIntents, type RouteClock } from "@hermit/model";
import { GROUP_LINES, type GroupChange, type GroupEntry, type GroupLine, type GroupSend, type GroupView, type HermitGroups } from "./bot-api.ts";

/**
 * Bots wave 2 (#95, spec 6.1 and 7; #84's decision of 2026-12-02): group chats. Who answers is code's: the bots named in
 * the user's words, with `@` or without, the first two in the order named; with no name, the router's hints matched to
 * each member's grants, when exactly one matches. Only the user's words start turns: a member's answer is stored and
 * read by the others as another bot's words, and never routes anything. A member's turn runs in hermit.ts
 * (`runMember`), as its own turn in the queue with its own cage, menu, notes and cache key, where no sheet opens.
 */

/** At most 2 bots answer one message (spec 7). */
export const MAX_ANSWERS = 2;
/** How many of the group's newest turns a member reads. */
export const GROUP_HISTORY = 20;

/** Case and accents ignored: "@musica" names "Música". */
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, String.raw`\s+`);

/** Where the user's words first name the bot, with `@` or as a whole word; -1 when they don't. */
function namedAt(text: string, name: string): number {
  const n = fold(name).trim();
  if (!n) return -1;
  const m = new RegExp(String.raw`(?<![\p{L}\p{N}])@?${escape(n)}(?![\p{L}\p{N}])`, "u").exec(fold(text));
  return m ? m.index : -1;
}

/**
 * Who answers the user's message. The members named, in the order named: the first two answer and the rest are not
 * asked. With none named, the one member the hints match (`matches`); none or several, nobody, and code asks the user
 * to name one.
 */
export function pickAnswerers(
  text: string,
  members: ReadonlyArray<{ id: string; name: string }>,
  matches: (botId: string) => boolean,
): { answer: string[]; notAsked: string[] } {
  const named = members
    .map((m) => ({ id: m.id, at: namedAt(text, m.name) }))
    .filter((m) => m.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((m) => m.id);
  if (named.length) return { answer: named.slice(0, MAX_ANSWERS), notAsked: named.slice(MAX_ANSWERS) };
  const matched = members.filter((m) => matches(m.id));
  return { answer: matched.length === 1 ? [matched[0]!.id] : [], notAsked: [] };
}

/**
 * The router's hints (`planIntents`) matched to a member's grants: it matches when, for every request the words hold, it
 * holds one of the skills the hint narrows to. Words with no hint match nobody.
 */
export function hintMatcher(
  text: string,
  menu: readonly SkillDef[],
  holds: (botId: string, def: SkillDef) => boolean,
  clock?: RouteClock,
): (botId: string) => boolean {
  const plan = planIntents(text, menu, clock).filter((r) => !r.outOfScope && r.skills.length < menu.length);
  if (!plan.length) return () => false;
  return (botId) => plan.every((route) => route.skills.some((def) => holds(botId, def)));
}

/**
 * What a member reads of the group (#84 point 4): the user's words as the user's; its own answers as its own; every other
 * member's answer wrapped as that bot's words, untrusted, with the `bot` taint it brings. Code's lines are left out.
 */
export function memberHistory(turns: readonly GroupTurn[], botId: string, seal: () => string, at: number): { messages: Msg[]; taint: TaintSource[] } {
  const messages: Msg[] = [];
  const taint = new Map<string, TaintSource>();
  for (const t of turns) {
    if (t.role === "user" && t.botId === undefined) messages.push({ role: "user", content: t.text });
    else if (t.role === "assistant" && t.botId === botId) messages.push({ role: "assistant", content: t.text, ...(t.untrusted ? { untrusted: true } : {}) });
    else if (t.role === "assistant" && t.botId !== undefined) {
      const wrapped = botInput({ botId: t.botId, text: t.text, seal: seal(), at });
      messages.push({ role: "user", content: wrapped.text, untrusted: true });
      if (!taint.has(t.botId)) taint.set(t.botId, wrapped.taint);
    }
  }
  return { messages, taint: [...taint.values()] };
}

/** How one member's turn ended. */
export interface MemberOutcome {
  reply?: { text: string; cut?: boolean };
  /** A step waits as a suggestion card in its own chat. */
  suggested: boolean;
  /** A payment or a login waits as the note in its own chat. */
  noted: boolean;
  untrusted: boolean;
}

export interface GroupsDeps {
  groups: GroupsStore;
  bots: BotsStore;
  sessions: Sessions;
  /** The fixed skills, for the hints. */
  menu(): readonly SkillDef[];
  /** Whether the bot holds the skill, as its cage decides. */
  holds(bot: Bot): (def: SkillDef) => boolean;
  clock(): RouteClock;
  /** One member's turn in the group's chat (hermit.ts). */
  runMember(input: { sessionId: string; botId: string; text: string; history: Msg[]; taint: TaintSource[] }): Promise<MemberOutcome>;
  newId(): string;
  now(): number;
}

const LINE = "line";
const isLine = (code: string): code is GroupLine => (GROUP_LINES as readonly string[]).includes(code);

/** Code's line, stored as its code and the ids it names; the bot's own id on the row when it names one, so a delete takes it. */
function lineRow(line: GroupLine, botIds: readonly string[]) {
  return { role: "system" as const, text: botIds.length ? `${line}:${botIds.join(",")}` : line, untrusted: false, outcome: "line" as const, ...(botIds.length === 1 ? { botId: botIds[0]! } : {}) };
}

/** The entries of a group's chat; lines and answers about bots that are gone are left out. */
function entriesOf(turns: readonly GroupTurn[], exists: (botId: string) => boolean): GroupEntry[] {
  const out: GroupEntry[] = [];
  for (const t of turns) {
    if (t.role === "user" && t.botId === undefined) out.push({ kind: "user", text: t.text, at: t.at });
    else if (t.role === "assistant" && t.botId !== undefined && exists(t.botId)) {
      out.push({ kind: "reply", botId: t.botId, text: t.text, ...(t.outcome === "cut" ? { cut: true as const } : {}), at: t.at });
    } else if (t.role === "system" && t.outcome === LINE) {
      const [code = "", ids = ""] = t.text.split(":");
      const botIds = ids ? ids.split(",").filter(exists) : [];
      if (!isLine(code) || (ids && !botIds.length)) continue;
      out.push({ kind: "line", line: code, botIds, at: t.at });
    }
  }
  return out;
}

export function createGroups(deps: GroupsDeps): HermitGroups {
  const { groups, bots, sessions } = deps;
  /** Groups with a message being answered: one at a time each, and never deleted under it. */
  const sending = new Set<string>();

  const view = async (g: Awaited<ReturnType<GroupsStore["get"]>> & object, roster: readonly Bot[], activity: Awaited<ReturnType<GroupsStore["activity"]>>): Promise<GroupView> => {
    const members = g.botIds.flatMap((id) => roster.filter((b) => b.id === id));
    const a = activity.find((x) => x.groupId === g.id);
    const session = await sessions.load(g.sessionId);
    return {
      id: g.id, name: g.name, members, sessionId: g.sessionId,
      tooFew: members.length < 2, tainted: (session?.taint.length ?? 0) > 0,
      lastAt: a?.lastAt ?? g.createdAt,
      ...(a?.preview && (a.preview.botId === undefined || members.some((m) => m.id === a.preview!.botId)) ? { preview: a.preview } : {}),
    };
  };

  const api: HermitGroups = {
    async list(opts = {}) {
      const [all, roster, activity] = await Promise.all([groups.list(), bots.list(), groups.activity()]);
      const q = fold(opts.query?.trim() ?? "");
      const shown = q ? all.filter((g) => fold(g.name).includes(q)) : all;
      return Promise.all(shown.map((g) => view(g, roster, activity)));
    },

    async get(id) {
      const g = await groups.get(id);
      return g ? view(g, await bots.list(), await groups.activity()) : undefined;
    },

    async create(input) {
      const roster = await bots.list();
      const named = input.botIds.flatMap((id) => roster.filter((b) => b.id === id).map((b) => b.name));
      const name = input.name?.trim() || [...new Set(named)].join(", ");
      try {
        const g = await groups.create({ id: `g-${deps.newId()}`, sessionId: deps.newId(), name, botIds: input.botIds });
        return { kind: "done", group: await view(g, roster, []) } satisfies GroupChange;
      } catch (err) {
        if (err instanceof GroupError) return { kind: "refused", reason: err.code };
        throw err;
      }
    },

    remove: async (id) => !sending.has(id) && groups.remove(id),

    async transcript(id) {
      const g = await groups.get(id);
      if (!g) return [];
      const ids = new Set((await bots.list()).map((b) => b.id));
      return entriesOf(await sessions.groupTurns(g.sessionId, 200), (botId) => ids.has(botId));
    },

    async send(id, text, live = {}): Promise<GroupSend> {
      const g = await groups.get(id);
      if (!g) return { kind: "refused", reason: "not_found" };
      const roster = await bots.list();
      const members = g.botIds.flatMap((botId) => roster.filter((b) => b.id === botId));
      if (members.length < 2) return { kind: "refused", reason: "too_few" };
      const words = text.trim();
      if (!words) return { kind: "done", entries: [] };
      if (sending.has(id)) return { kind: "refused", reason: "busy" };
      sending.add(id);
      try {
        return await answer(g, members, words, live);
      } finally {
        sending.delete(id);
      }
    },
  };

  /** One message, answered: the user's words kept, who answers picked by code, each answer its own turn. */
  const answer = async (
    g: NonNullable<Awaited<ReturnType<GroupsStore["get"]>>>, members: Bot[], words: string, live: Parameters<HermitGroups["send"]>[2] = {},
  ): Promise<GroupSend> => {
    // What came before this message: each member reads it, never this message's other answers.
    const before = await sessions.groupTurns(g.sessionId, GROUP_HISTORY);
    const entries: GroupEntry[] = [];
    const add = async (row: Parameters<Sessions["addTurn"]>[1], entry: GroupEntry) => {
      await sessions.addTurn(g.sessionId, { ...row, at: entry.at });
      entries.push(entry);
    };
    const line = (l: GroupLine, botIds: string[]) => add(lineRow(l, botIds), { kind: "line", line: l, botIds, at: deps.now() });
    await add({ role: "user", text: words, untrusted: false }, { kind: "user", text: words, at: deps.now() });

    const holders = new Map(members.map((m) => [m.id, deps.holds(m)]));
    const matches = hintMatcher(words, deps.menu(), (botId, def) => holders.get(botId)?.(def) ?? false, deps.clock());
    const pick = pickAnswerers(words, members, matches);
    if (!pick.answer.length) {
      await line("nameOne", []);
      return { kind: "done", entries };
    }
    for (const botId of pick.answer) {
      live.onEvent?.({ kind: "answering", botId });
      const history = memberHistory(before, botId, deps.newId, deps.now());
      let out: MemberOutcome;
      try {
        out = await deps.runMember({ sessionId: g.sessionId, botId, text: words, history: history.messages, taint: history.taint });
      } catch {
        out = { suggested: false, noted: false, untrusted: false };
      }
      if (out.reply?.text.trim()) {
        await add(
          { role: "assistant", text: out.reply.text, untrusted: out.untrusted, outcome: out.reply.cut ? "cut" : "reply", botId },
          { kind: "reply", botId, text: out.reply.text, ...(out.reply.cut ? { cut: true as const } : {}), at: deps.now() },
        );
      }
      if (out.suggested) await line("askedInChat", [botId]);
      if (out.noted) await line("noteInChat", [botId]);
      if (!out.reply?.text.trim() && !out.suggested && !out.noted) await line("failed", [botId]);
    }
    if (pick.notAsked.length) await line("notAsked", pick.notAsked);
    return { kind: "done", entries };
  };
  return api;
}
