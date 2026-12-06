import type { SqlPort } from "./ports.ts";
import { HERMIT_BOT_ID, type ChatSummary } from "./bots.ts";
import { quoteSafe } from "./quote.ts";
import type { Msg, SessionState, TaintSource } from "./types.ts";

/**
 * ENT-Session and ENT-ChatTurn: the conversation with Hermit, kept in the encrypted database (US-CHAT-07).
 * Taint is sticky for the life of a session (FR-CAGE-04): once set it is never cleared here.
 */
export interface StoredTurn {
  role: Msg["role"];
  text: string;
  untrusted: boolean;
  /**
   * Set on the assistant message the chat showed as the turn's answer, so a restart can show it again. Q155: "cut" is
   * a reply that stopped at its token cap, "stopped" one the user stopped while it was written; both still say so.
   * #95: "line" is a group chat's code-written line, a system turn no model reads.
   */
  outcome?: "reply" | "question" | "cut" | "stopped" | "line";
  at: number;
}

/**
 * What HM-CHAT-01 showed: the user's words and Hermit's final answers, never tool calls or tool results. `cut` (Q155):
 * the reply stopped short, at its cap or, with `stopped`, because the user stopped it; the chat says so.
 */
export interface TranscriptEntry { kind: "user" | "reply" | "question"; text: string; cut?: true; stopped?: true }

/** Q155: the session's last turn, when it is a reply the chat showed. */
export interface LastReply {
  id: number;
  text: string;
  /** It stopped short: Seguir can write the next part. */
  cut: boolean;
  /** The user stopped it while it was written (a kind of cut). */
  stopped: boolean;
  untrusted: boolean;
}

export interface Sessions {
  /** `botId` is Hermit's when absent. */
  start(opts: { id: string; attended: boolean; botId?: string }): Promise<SessionState>;
  load(id: string): Promise<SessionState | undefined>;
  /** `botId`: in a group's chat (#95), the member that answered or whose code-written line it is. */
  addTurn(sessionId: string, turn: Omit<StoredTurn, "at"> & { at?: number; botId?: string }): Promise<void>;
  /** #95: a group chat's newest `limit` turns, oldest first, each with the member it belongs to (none for the user's). */
  groupTurns(sessionId: string, limit?: number): Promise<GroupTurn[]>;
  markTainted(sessionId: string, source: TaintSource): Promise<SessionState>;
  /** Oldest first, as model messages. Untrusted turns keep their flag. */
  history(sessionId: string, limit?: number): Promise<Msg[]>;
  /** The bot's attended session with the newest activity (a start counts), which its chat resumes after a restart. */
  latest(botId?: string): Promise<string | undefined>;
  /** The bot's attended chats, newest activity first. */
  chats(botId: string): Promise<ChatSummary[]>;
  /** Oldest first, the newest `limit` entries (US-CHAT-07). */
  transcript(sessionId: string, limit?: number): Promise<TranscriptEntry[]>;
  /** "Clear conversation": that bot's sessions and turns go (Hermit's when absent); notes and the signed log are other tables. */
  clear(botId?: string): Promise<void>;
  /** Q155: the session's very last turn when it is a reply the chat showed; anything after it means there is none. */
  lastReply(sessionId: string): Promise<LastReply | undefined>;
  /**
   * Q155: Seguir wrote the next part of that reply: its words grow in place, and `outcome` says whether it now ends
   * ("reply"), still stops at its cap ("cut") or was stopped by the user again ("stopped").
   */
  extendReply(sessionId: string, id: number, text: string, outcome: "reply" | "cut" | "stopped"): Promise<void>;
  /**
   * #107: a chat the upgrade left untitled (migration 17 added the column empty) gets its first user turn's words as
   * its title, as `addTurn` would have named it; a chat with a title keeps it, and one with no user turn stays
   * untitled. A second call changes nothing.
   */
  backfillTitles(): Promise<void>;
}

/** #95: one turn of a group's chat. `line`: a code-written line, stored as its code and the bots it names. */
export interface GroupTurn { id: number; role: Msg["role"]; text: string; untrusted: boolean; outcome?: string; botId?: string; at: number }

interface SessionRow { id: string; attended: number; tainted: number; started_at: number; bot_id: string }

/** A session's newest activity: its latest turn, or its start when it has none. */
const ACTIVITY = "MAX(COALESCE(MAX(t.at), 0), s.started_at)";

/** Taint sources live in memory for the running session; after a restart a tainted session stays tainted. */
const RESTORED: TaintSource = { kind: "inbound_message", ref: "restored", at: 0 };

export function createSessions(sql: SqlPort, now: () => number = Date.now): Sessions {
  const live = new Map<string, SessionState>();
  const api: Sessions = {
    async start({ id, attended, botId = HERMIT_BOT_ID }) {
      // #102: a new chat counts as read until just before it starts, so its first words are unread until it is seen. A
      // chat from before migration 22 has no mark and counts nothing unread.
      const at = now();
      await sql.exec("INSERT INTO sessions (id, attended, tainted, started_at, bot_id, read_at) VALUES (?, ?, 0, ?, ?, ?)", [id, attended ? 1 : 0, at, botId, at - 1]);
      const s: SessionState = { id, taint: [], unattended: !attended, botId };
      live.set(id, s);
      return s;
    },
    async load(id) {
      const cached = live.get(id);
      if (cached) return cached;
      const [row] = await sql.query<SessionRow>("SELECT * FROM sessions WHERE id = ?", [id]);
      if (!row) return undefined;
      const s: SessionState = { id, taint: row.tainted ? [RESTORED] : [], unattended: row.attended === 0, botId: row.bot_id };
      live.set(id, s);
      return s;
    },
    async addTurn(sessionId, t) {
      await sql.exec("INSERT INTO chat_turns (session_id, role, text, untrusted, outcome, at, bot_id) VALUES (?, ?, ?, ?, ?, ?, ?)", [
        sessionId, t.role, t.text, t.untrusted ? 1 : 0, t.outcome ?? null, t.at ?? now(), t.botId ?? null,
      ]);
      // The first user words name the chat, once; a turn with no words leaves it untitled for the next one.
      const title = t.role === "user" ? quoteSafe(t.text, 60) : "";
      if (title) await sql.exec("UPDATE sessions SET title = ? WHERE id = ? AND title IS NULL", [title, sessionId]);
    },
    async backfillTitles() {
      // #107: the chats migration 17 left with an empty title are named by their first user turn, as addTurn names a
      // chat when its first words arrive; only the untitled ones, so a titled chat keeps its own words.
      const rows = await sql.query<{ id: string; chat: string }>(
        `SELECT s.id AS id, (SELECT t.text FROM chat_turns t WHERE t.session_id = s.id AND t.role = 'user' ORDER BY t.at, t.id LIMIT 1) AS chat
         FROM sessions s WHERE s.title IS NULL AND EXISTS (SELECT 1 FROM chat_turns t WHERE t.session_id = s.id AND t.role = 'user')`,
      );
      for (const row of rows) {
        const title = quoteSafe(row.chat, 60);
        if (title) await sql.exec("UPDATE sessions SET title = ? WHERE id = ? AND title IS NULL", [title, row.id]);
      }
    },
    async markTainted(sessionId, source) {
      const s = await api.load(sessionId);
      if (!s) throw new Error(`No session ${sessionId}.`);
      await sql.exec("UPDATE sessions SET tainted = 1 WHERE id = ?", [sessionId]);
      s.taint.push(source);
      return s;
    },
    async history(sessionId, limit = 40) {
      // The window starts at a multiple of half the limit, so it holds between limit/2 and limit messages and
      // its first message changes only every limit/2 messages. A window sliding by one message would change
      // the start of the prompt on every turn and defeat the prompt cache (harness-sota-parity.md).
      const [{ n } = { n: 0 }] = await sql.query<{ n: number }>("SELECT COUNT(*) AS n FROM chat_turns WHERE session_id = ?", [sessionId]);
      const step = Math.max(1, Math.floor(limit / 2));
      const start = Math.ceil(Math.max(0, n - limit) / step) * step;
      const rows = await sql.query<{ role: Msg["role"]; text: string; untrusted: number }>(
        "SELECT role, text, untrusted FROM chat_turns WHERE session_id = ? ORDER BY at, id LIMIT ? OFFSET ?",
        [sessionId, n - start, start],
      );
      return rows.map((r) => (r.untrusted ? { role: r.role, content: r.text, untrusted: true } : { role: r.role, content: r.text }));
    },
    async groupTurns(sessionId, limit = 40) {
      const rows = await sql.query<{ id: number; role: Msg["role"]; text: string; untrusted: number; outcome: string | null; bot_id: string | null; at: number }>(
        "SELECT id, role, text, untrusted, outcome, bot_id, at FROM chat_turns WHERE session_id = ? ORDER BY at DESC, id DESC LIMIT ?",
        [sessionId, limit],
      );
      return rows.reverse().map((r) => ({
        id: r.id, role: r.role, text: r.text, untrusted: r.untrusted === 1, at: r.at,
        ...(r.outcome !== null ? { outcome: r.outcome } : {}), ...(r.bot_id !== null ? { botId: r.bot_id } : {}),
      }));
    },
    async latest(botId = HERMIT_BOT_ID) {
      const [row] = await sql.query<{ id: string }>(
        `SELECT s.id FROM sessions s LEFT JOIN chat_turns t ON t.session_id = s.id
         WHERE s.bot_id = ? AND s.attended = 1 AND s.group_id IS NULL GROUP BY s.id ORDER BY ${ACTIVITY} DESC, s.rowid DESC LIMIT 1`,
        [botId],
      );
      return row?.id;
    },
    async chats(botId) {
      const rows = await sql.query<{ id: string; title: string | null; started_at: number; last_at: number }>(
        `SELECT s.id, s.title, s.started_at, ${ACTIVITY} AS last_at FROM sessions s LEFT JOIN chat_turns t ON t.session_id = s.id
         WHERE s.bot_id = ? AND s.attended = 1 AND s.group_id IS NULL GROUP BY s.id ORDER BY last_at DESC, s.rowid DESC`,
        [botId],
      );
      return rows.map((r) => ({ id: r.id, ...(r.title ? { title: r.title } : {}), startedAt: r.started_at, lastAt: r.last_at }));
    },
    async transcript(sessionId, limit = 60) {
      const rows = await sql.query<{ role: Msg["role"]; text: string; outcome: StoredTurn["outcome"] | null }>(
        `SELECT role, text, outcome FROM chat_turns
         WHERE session_id = ? AND (role = 'user' OR (role = 'assistant' AND outcome IN ('reply', 'question', 'cut', 'stopped')))
         ORDER BY at DESC, id DESC LIMIT ?`,
        [sessionId, limit],
      );
      return rows.reverse().map((r): TranscriptEntry => {
        if (r.role === "user") return { kind: "user", text: r.text };
        if (r.outcome === "question") return { kind: "question", text: r.text };
        if (r.outcome === "cut") return { kind: "reply", text: r.text, cut: true };
        if (r.outcome === "stopped") return { kind: "reply", text: r.text, cut: true, stopped: true };
        return { kind: "reply", text: r.text };
      });
    },
    async lastReply(sessionId) {
      const [row] = await sql.query<{ id: number; role: Msg["role"]; text: string; untrusted: number; outcome: StoredTurn["outcome"] | null }>(
        "SELECT id, role, text, untrusted, outcome FROM chat_turns WHERE session_id = ? ORDER BY at DESC, id DESC LIMIT 1",
        [sessionId],
      );
      if (!row || row.role !== "assistant" || (row.outcome !== "reply" && row.outcome !== "cut" && row.outcome !== "stopped")) return undefined;
      return { id: row.id, text: row.text, cut: row.outcome !== "reply", stopped: row.outcome === "stopped", untrusted: row.untrusted === 1 };
    },
    async extendReply(sessionId, id, text, outcome) {
      // Only an assistant reply of this session; the row keeps its place, so history and transcript read it grown.
      await sql.exec("UPDATE chat_turns SET text = ?, outcome = ? WHERE id = ? AND session_id = ? AND role = 'assistant' AND outcome IN ('reply', 'cut', 'stopped')", [
        text, outcome, id, sessionId,
      ]);
    },
    async clear(botId = HERMIT_BOT_ID) {
      await sql.transaction(async (tx) => {
        await tx.exec("DELETE FROM chat_turns WHERE session_id IN (SELECT id FROM sessions WHERE bot_id = ?)", [botId]);
        await tx.exec("DELETE FROM sessions WHERE bot_id = ?", [botId]);
      });
      for (const [id, st] of live) if ((st.botId ?? HERMIT_BOT_ID) === botId) live.delete(id);
    },
  };
  return api;
}
