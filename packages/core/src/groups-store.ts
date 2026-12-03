import type { SqlPort } from "./ports.ts";
import { MAX_BOT_NAME_CHARS } from "./bots.ts";

/**
 * Bots wave 2 (#95, #79 point 4, spec 6.1): group chats. A group is the user and 2 to 6 bots; its chat is one session
 * with `group_id` set and the group's id as its `bot_id`, so no bot's own chats list it. The count is checked here, in
 * code. Deleting a bot takes it out of its groups (`BotsStore.remove`); a group left with fewer than 2 stays, and says so.
 */

export const MIN_GROUP_BOTS = 2;
export const MAX_GROUP_BOTS = 6;

export type GroupErrorCode = "too_few" | "too_many" | "not_found";

export class GroupError extends Error {
  readonly code: GroupErrorCode;

  constructor(code: GroupErrorCode, message: string) {
    super(message);
    this.name = "GroupError";
    this.code = code;
  }
}

export interface BotGroup {
  id: string;
  name: string;
  /** In the order the user picked them. */
  botIds: string[];
  /** The group's chat. */
  sessionId: string;
  createdAt: number;
}

export interface GroupActivity {
  groupId: string;
  lastAt: number;
  /** The newest words in the chat, the user's or a member's; never a code-written line. */
  preview?: { who: "user" | "bot"; botId?: string; text: string };
}

export interface GroupsStore {
  create(input: { id: string; sessionId: string; name: string; botIds: readonly string[] }): Promise<BotGroup>;
  list(): Promise<BotGroup[]>;
  get(id: string): Promise<BotGroup | undefined>;
  /** The group, its members and its chat. */
  remove(id: string): Promise<boolean>;
  activity(): Promise<GroupActivity[]>;
}

// eslint-disable-next-line no-control-regex -- flattening control characters is the point.
const BREAKS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;

/** A group's name on one line, at most a bot name's length; empty when nothing is left. */
export function cleanGroupName(raw: string): string {
  return [...raw.replace(BREAKS, " ").replace(/\s+/g, " ").trim()].slice(0, MAX_BOT_NAME_CHARS).join("").trim();
}

export function createGroupsStore(sql: SqlPort, now: () => number = Date.now): GroupsStore {
  async function load(q: SqlPort, where = "", params: unknown[] = []): Promise<BotGroup[]> {
    const rows = await q.query<{ id: string; name: string; created_at: number; session_id: string | null }>(
      `SELECT g.id, g.name, g.created_at, (SELECT s.id FROM sessions s WHERE s.group_id = g.id LIMIT 1) AS session_id
       FROM bot_groups g ${where} ORDER BY g.created_at, g.rowid`,
      params,
    );
    if (!rows.length) return [];
    const members = await q.query<{ group_id: string; bot_id: string }>("SELECT group_id, bot_id FROM bot_group_members ORDER BY position");
    return rows.map((r) => ({
      id: r.id, name: r.name, createdAt: r.created_at, sessionId: r.session_id ?? "",
      botIds: members.filter((m) => m.group_id === r.id).map((m) => m.bot_id),
    }));
  }

  return {
    async create(input) {
      const botIds = [...new Set(input.botIds)];
      if (botIds.length < MIN_GROUP_BOTS) throw new GroupError("too_few", `A group needs at least ${MIN_GROUP_BOTS} bots.`);
      if (botIds.length > MAX_GROUP_BOTS) throw new GroupError("too_many", `A group holds at most ${MAX_GROUP_BOTS} bots.`);
      const name = cleanGroupName(input.name);
      return sql.transaction(async (tx) => {
        for (const id of botIds) {
          const [found] = await tx.query<{ id: string }>("SELECT id FROM bots WHERE id = ?", [id]);
          if (!found) throw new GroupError("not_found", "That bot doesn't exist.");
        }
        const at = now();
        await tx.exec("INSERT INTO bot_groups (id, name, created_at) VALUES (?, ?, ?)", [input.id, name, at]);
        for (const [i, botId] of botIds.entries()) {
          await tx.exec("INSERT INTO bot_group_members (group_id, bot_id, position) VALUES (?, ?, ?)", [input.id, botId, i]);
        }
        await tx.exec("INSERT INTO sessions (id, attended, tainted, started_at, bot_id, group_id) VALUES (?, 1, 0, ?, ?, ?)", [
          input.sessionId, at, input.id, input.id,
        ]);
        return { id: input.id, name, botIds, sessionId: input.sessionId, createdAt: at };
      });
    },

    list: () => load(sql),

    async get(id) {
      return (await load(sql, "WHERE g.id = ?", [id]))[0];
    },

    async remove(id) {
      return sql.transaction(async (tx) => {
        const [found] = await tx.query<{ id: string }>("SELECT id FROM bot_groups WHERE id = ?", [id]);
        if (!found) return false;
        await tx.exec("DELETE FROM chat_turns WHERE session_id IN (SELECT id FROM sessions WHERE group_id = ?)", [id]);
        await tx.exec("DELETE FROM sessions WHERE group_id = ?", [id]);
        await tx.exec("DELETE FROM bot_group_members WHERE group_id = ?", [id]);
        await tx.exec("DELETE FROM bot_groups WHERE id = ?", [id]);
        return true;
      });
    },

    async activity() {
      const rows = await sql.query<{ group_id: string; role: "user" | "assistant"; bot_id: string | null; text: string; at: number }>(
        `SELECT group_id, role, bot_id, text, at FROM (
           SELECT s.group_id AS group_id, t.role AS role, t.bot_id AS bot_id, t.text AS text, t.at AS at,
                  ROW_NUMBER() OVER (PARTITION BY s.group_id ORDER BY t.at DESC, t.id DESC) AS rn
           FROM chat_turns t JOIN sessions s ON s.id = t.session_id
           WHERE s.group_id IS NOT NULL AND (t.role = 'user' OR (t.role = 'assistant' AND t.outcome IN ('reply', 'question', 'cut')))
         ) WHERE rn = 1`,
      );
      return rows.map((r) => ({
        groupId: r.group_id,
        lastAt: r.at,
        preview: r.role === "user" ? { who: "user" as const, text: r.text } : { who: "bot" as const, ...(r.bot_id ? { botId: r.bot_id } : {}), text: r.text },
      }));
    },
  };
}
