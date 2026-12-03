import { decodeReadKinds, encodeReadKinds, type ReadKind } from "./bots.ts";
import type { SqlPort } from "./ports.ts";

/**
 * The cards in a bot's chat (#79 point 3, #92; migration 20). A card holds code's values only, never the bot's words:
 * a suggestion keeps the skill, its exact arguments and their hash, and what tainted the run; a money or login note
 * keeps nothing but its kind (Q206). A card stays open until the user acts on it or dismisses it.
 */

export type BotCardKind = "suggestion" | "result" | "money_note" | "login_note" | "handoff_fold" | "routine_fold" | "check_in";
export type BotCardStatus = "open" | "done" | "dismissed" | "expired";

export interface BotCard {
  id: string;
  botId: string;
  /** The session the card came from (an alone turn's). */
  sessionId: string;
  kind: BotCardKind;
  fields: Record<string, unknown>;
  status: BotCardStatus;
  /** What the run that made it had read. */
  kinds: ReadKind[];
  createdAt: number;
  updatedAt: number;
}

export interface NewBotCard {
  id: string;
  botId: string;
  sessionId: string;
  kind: BotCardKind;
  fields: Record<string, unknown>;
  kinds: readonly ReadKind[];
}

export interface BotCardsStore {
  add(card: NewBotCard): Promise<BotCard>;
  get(id: string): Promise<BotCard | undefined>;
  /** Open cards, oldest first: one bot's, or every bot's. */
  open(botId?: string): Promise<BotCard[]>;
  /** Closes an open card. False when it wasn't open (already acted on, dismissed, or gone). */
  close(id: string, status: Exclude<BotCardStatus, "open">): Promise<boolean>;
  /**
   * #93: an open card's fields, replaced by code as what it shows changes (a folded handoff's count and state). False when
   * it wasn't open.
   */
  update(id: string, fields: Record<string, unknown>): Promise<boolean>;
}

interface Row {
  id: string; bot_id: string; session_id: string; kind: BotCardKind; fields: string; status: BotCardStatus; kinds: string;
  created_at: number; updated_at: number;
}

function parseFields(text: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const toCard = (r: Row): BotCard => ({
  id: r.id, botId: r.bot_id, sessionId: r.session_id, kind: r.kind, fields: parseFields(r.fields), status: r.status,
  kinds: decodeReadKinds(r.kinds), createdAt: r.created_at, updatedAt: r.updated_at,
});

const COLUMNS = "id, bot_id, session_id, kind, fields, status, kinds, created_at, updated_at";

export function createBotCardsStore(sql: SqlPort, now: () => number): BotCardsStore {
  const get = async (id: string) => {
    const [row] = await sql.query<Row>(`SELECT ${COLUMNS} FROM bot_cards WHERE id = ?`, [id]);
    return row ? toCard(row) : undefined;
  };
  return {
    async add(card) {
      const at = now();
      await sql.exec(
        `INSERT INTO bot_cards (${COLUMNS}) VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
        [card.id, card.botId, card.sessionId, card.kind, JSON.stringify(card.fields), encodeReadKinds(card.kinds), at, at],
      );
      return (await get(card.id))!;
    },
    get,
    async open(botId) {
      const rows = botId === undefined
        ? await sql.query<Row>(`SELECT ${COLUMNS} FROM bot_cards WHERE status = 'open' ORDER BY created_at, rowid`)
        : await sql.query<Row>(`SELECT ${COLUMNS} FROM bot_cards WHERE status = 'open' AND bot_id = ? ORDER BY created_at, rowid`, [botId]);
      return rows.map(toCard);
    },
    async close(id, status) {
      return sql.transaction(async (tx) => {
        const [row] = await tx.query<{ status: BotCardStatus }>("SELECT status FROM bot_cards WHERE id = ?", [id]);
        if (row?.status !== "open") return false;
        await tx.exec("UPDATE bot_cards SET status = ?, updated_at = ? WHERE id = ?", [status, now(), id]);
        return true;
      });
    },
    async update(id, fields) {
      return sql.transaction(async (tx) => {
        const [row] = await tx.query<{ status: BotCardStatus }>("SELECT status FROM bot_cards WHERE id = ?", [id]);
        if (row?.status !== "open") return false;
        await tx.exec("UPDATE bot_cards SET fields = ?, updated_at = ? WHERE id = ?", [JSON.stringify(fields), now(), id]);
        return true;
      });
    },
  };
}
