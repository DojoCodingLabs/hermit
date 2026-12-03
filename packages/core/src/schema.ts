import type { SqlPort } from "./ports.ts";

/**
 * The on-device schema (PRD 2.9), as numbered, forward-only migrations.
 * Each W1 slice owns one pre-assigned slot (Part 3.6), so parallel agents never edit the same migration.
 * Statements use IF NOT EXISTS so databases created by the earlier per-module `migrate()` calls upgrade cleanly.
 */
export interface Migration {
  id: number;
  name: string;
  /** The slice that owns this migration slot. */
  slice: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    id: 1,
    name: "notes",
    slice: "SL-04",
    sql: `
      CREATE TABLE IF NOT EXISTS notes (
        id INTEGER PRIMARY KEY, fact TEXT NOT NULL, tainted INTEGER NOT NULL, created_at INTEGER NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
        fact, content='notes', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
      CREATE TRIGGER IF NOT EXISTS notes_ai AFTER INSERT ON notes BEGIN
        INSERT INTO notes_fts(rowid, fact) VALUES (new.id, new.fact); END;
      CREATE TRIGGER IF NOT EXISTS notes_ad AFTER DELETE ON notes BEGIN
        INSERT INTO notes_fts(notes_fts, rowid, fact) VALUES ('delete', old.id, old.fact); END;`,
  },
  {
    id: 2,
    name: "audit",
    slice: "SL-08",
    sql: `
      CREATE TABLE IF NOT EXISTS audit (
        seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL, session_id TEXT NOT NULL, event TEXT NOT NULL,
        skill TEXT, args_hash TEXT, decision TEXT, outcome TEXT,
        prev_hash TEXT NOT NULL, hash TEXT NOT NULL, sig TEXT NOT NULL);
      CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN
        SELECT RAISE(ABORT, 'audit is append-only'); END;`,
  },
  {
    id: 3,
    name: "reminders",
    slice: "SL-05",
    sql: `
      CREATE TABLE IF NOT EXISTS reminders (
        id INTEGER PRIMARY KEY, text TEXT NOT NULL, at INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','fired','done','cancelled')),
        notification_id TEXT, created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS reminders_pending ON reminders (state, at);`,
  },
  {
    id: 4,
    name: "messages",
    slice: "SL-06",
    sql: `
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY, app TEXT NOT NULL CHECK (app IN ('whatsapp','whatsapp_business')),
        title TEXT NOT NULL, key TEXT NOT NULL, reply_handle TEXT, last_at INTEGER NOT NULL,
        UNIQUE (app, key));
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        sender TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, notification_key TEXT NOT NULL,
        UNIQUE (notification_key, at));
      CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages (conversation_id, at);`,
  },
  {
    id: 5,
    name: "sessions_and_turns",
    slice: "SL-02",
    sql: `
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, attended INTEGER NOT NULL, tainted INTEGER NOT NULL DEFAULT 0, started_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS chat_turns (
        id INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user','assistant','tool','system')),
        text TEXT NOT NULL, untrusted INTEGER NOT NULL DEFAULT 0, outcome TEXT, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS chat_turns_by_session ON chat_turns (session_id, at);`,
  },
  {
    id: 6,
    name: "approvals",
    slice: "SL-07",
    sql: `
      CREATE TABLE IF NOT EXISTS approvals (
        request_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, skill TEXT NOT NULL, args_hash TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','denied','expired')),
        at INTEGER NOT NULL);`,
  },
  {
    id: 7,
    name: "settings_and_model",
    slice: "SL-01",
    sql: `
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS model_installs (
        model_id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, verified_at INTEGER);`,
  },
  {
    id: 8,
    name: "local_events",
    slice: "W0",
    sql: `
      CREATE TABLE IF NOT EXISTS local_events (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL, session_id TEXT, props TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS local_events_by_name ON local_events (name, at);`,
  },
  {
    id: 9,
    name: "host_counters",
    slice: "SL-25",
    sql: `
      CREATE TABLE IF NOT EXISTS host_counters (host TEXT PRIMARY KEY, count INTEGER NOT NULL, last_at INTEGER NOT NULL);`,
  },
  {
    id: 10,
    name: "audit_cleared_count",
    slice: "SL-32",
    sql: `
      ALTER TABLE audit ADD COLUMN cleared_count INTEGER;`,
  },
  {
    // ENT-Briefing (FR-NIGHT-02): one briefing per morning; the body holds the sections, the suggestions with
    // their arguments and hash, and the overnight log. The audit reason is the night job's code (US-NIGHT-03).
    id: 11,
    name: "briefings",
    slice: "SL-24",
    sql: `
      CREATE TABLE IF NOT EXISTS briefings (
        id TEXT PRIMARY KEY, date TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, body TEXT NOT NULL);
      ALTER TABLE audit ADD COLUMN reason TEXT;`,
  },
  {
    // ENT-VaultItem (FR-VAULT-01): names and exact origins readable, username, secret and notes sealed with the vault
    // key (AES-256-GCM, bound to the id). vault_meta holds the key check that proves an unwrapped key is this vault's.
    id: 12,
    name: "vault",
    slice: "SL-33",
    sql: `
      CREATE TABLE IF NOT EXISTS vault_items (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, origins TEXT NOT NULL, sealed TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS vault_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, key_check TEXT NOT NULL, created_at INTEGER NOT NULL);`,
  },
  {
    // SL-37 (FR-CAGE-06): every nonce a Keystore-signed approval used, so a signature is accepted once. Rows past their
    // expiry are pruned (an expired approval is refused by its expiry anyway). The audit keeps the signed payload's
    // hash and the signature on the approval entry.
    id: 13,
    name: "approval_nonces",
    slice: "SL-37",
    sql: `
      CREATE TABLE IF NOT EXISTS approval_nonces (nonce TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, used_at INTEGER NOT NULL);
      ALTER TABLE audit ADD COLUMN payload_hash TEXT;
      ALTER TABLE audit ADD COLUMN approval_sig TEXT;`,
  },
  {
    // ENT-ProfileField (US-FORM-03): the personal profile that fills forms, one row per kind, inside the vault's
    // encrypted database. A sensitive field holds only its value sealed with the vault key (AES-256-GCM, bound to the
    // kind); any other field holds its value. The checks keep a sensitive field from ever holding a plain value.
    id: 14,
    name: "profile",
    slice: "SL-35",
    sql: `
      CREATE TABLE IF NOT EXISTS profile_fields (
        kind TEXT PRIMARY KEY CHECK (kind IN ('given_name','family_name','email','phone','street_address','address_line2','city',
          'region','postal_code','country','birth_date','id_number','tax_id','passport_number')),
        sensitive INTEGER NOT NULL CHECK (sensitive IN (0, 1)),
        value TEXT, sealed TEXT, updated_at INTEGER NOT NULL,
        CHECK ((sensitive = 0 AND value IS NOT NULL AND sealed IS NULL) OR (sensitive = 1 AND value IS NULL AND sealed IS NOT NULL)),
        CHECK (sensitive = 1 OR kind NOT IN ('id_number','tax_id','passport_number')));`,
  },
  {
    // SL-40 (US-PAY-05, US-PAY-06, FR-PAY-03, FR-PAY-05): ENT-SpendingCap (per payment and rolling per day, USD₮ base
    // units as decimal text, one row per asset and network), ENT-Contact (payees the user saved on HM-PAY-05, one per
    // address and network) and the spend ledger: every transfer authorization reserved before its approval sheet, so
    // pending ones count against the caps until they settle or are proven void. A row's money never changes; only a
    // pending row's status (and its transaction hash) may.
    id: 15,
    name: "payments",
    slice: "SL-40",
    sql: `
      CREATE TABLE IF NOT EXISTS spending_caps (
        asset TEXT NOT NULL, network TEXT NOT NULL, per_payment TEXT NOT NULL, per_day TEXT NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY (asset, network));
      CREATE TABLE IF NOT EXISTS contacts (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL, network TEXT NOT NULL, created_at INTEGER NOT NULL,
        UNIQUE (address COLLATE NOCASE, network));
      CREATE TABLE IF NOT EXISTS spend_ledger (
        nonce TEXT PRIMARY KEY, amount TEXT NOT NULL, asset TEXT NOT NULL, network TEXT NOT NULL, payer TEXT NOT NULL,
        token TEXT NOT NULL, recipient TEXT NOT NULL, valid_before INTEGER NOT NULL, at_ms INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'settled', 'void')), tx_hash TEXT);
      CREATE INDEX IF NOT EXISTS spend_ledger_window ON spend_ledger (asset, network, at_ms);
      CREATE TRIGGER IF NOT EXISTS spend_ledger_moves_forward BEFORE UPDATE ON spend_ledger
        WHEN OLD.status <> 'pending' OR NEW.nonce IS NOT OLD.nonce OR NEW.amount IS NOT OLD.amount OR NEW.asset IS NOT OLD.asset
          OR NEW.network IS NOT OLD.network OR NEW.payer IS NOT OLD.payer OR NEW.token IS NOT OLD.token
          OR NEW.recipient IS NOT OLD.recipient OR NEW.valid_before IS NOT OLD.valid_before OR NEW.at_ms IS NOT OLD.at_ms
        BEGIN SELECT RAISE(ABORT, 'spend_ledger rows only move from pending'); END;`,
  },
  {
    // SL-41 (US-PAY-07, FR-PAY-04): what an x402 purchase bought. One row per authorization reserved for a merchant,
    // keyed by its spend_ledger nonce: the requirement hash (the address the user asked for and the offer's scheme,
    // network, token, payee and amount) so a second authorization for the same thing is refused while one is pending,
    // and the merchant's origin. Its status is the ledger row's; a row here never changes.
    id: 16,
    name: "merchant_purchases",
    slice: "SL-41",
    sql: `
      CREATE TABLE IF NOT EXISTS merchant_purchases (
        nonce TEXT PRIMARY KEY, requirement_hash TEXT NOT NULL CHECK (length(requirement_hash) = 64),
        origin TEXT NOT NULL CHECK (origin LIKE 'https://%'), created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS merchant_purchases_requirement ON merchant_purchases (requirement_hash);
      CREATE TRIGGER IF NOT EXISTS merchant_purchases_fixed BEFORE UPDATE ON merchant_purchases
        BEGIN SELECT RAISE(ABORT, 'merchant_purchases rows never change'); END;`,
  },
  {
    // BOT-W1 (multi-bot wave 1): more than one bot. Hermit's row is the primary (one partial unique index keeps it so);
    // every session so far is Hermit's, untainted notes stay NULL (the shared profile: they were about the user) and
    // tainted ones become Hermit's own. Foreign keys are off on the phone, so the store deletes children itself.
    // Amended in Task 10 before it reached master (security review 00:40): notes.kinds keeps what the session that saved
    // a note had read ("private", "web", both or neither), so the alone split holds across runs. Notes from before have
    // none: they were the user's own words or the chat's, never an alone run's. Amended again in Task 10's fix round:
    // audit.bot_id, the bot whose turn wrote an entry ("the signed log records bot ids"); signed into the entry's hash
    // when present, so entries from before bots, with none, verify as they did.
    id: 17,
    name: "bots",
    slice: "BOT-W1",
    sql: `
      CREATE TABLE IF NOT EXISTS bots (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', shape TEXT, color TEXT,
        is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)), pin_order INTEGER,
        hidden INTEGER NOT NULL DEFAULT 0, notify INTEGER NOT NULL DEFAULT 1,
        mode TEXT CHECK (mode IS NULL OR mode IN ('ask', 'auto', 'dont_ask')), created_at INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS bots_one_primary ON bots (is_primary) WHERE is_primary = 1;
      INSERT OR IGNORE INTO bots (id, name, is_primary, created_at) VALUES ('hermit', 'Hermit', 1, 0);
      CREATE TABLE IF NOT EXISTS bot_grants (bot_id TEXT NOT NULL, grp TEXT NOT NULL, PRIMARY KEY (bot_id, grp));
      CREATE TABLE IF NOT EXISTS bot_sources (
        bot_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('site', 'connector')), value TEXT NOT NULL,
        PRIMARY KEY (bot_id, kind, value));
      ALTER TABLE sessions ADD COLUMN bot_id TEXT NOT NULL DEFAULT 'hermit';
      ALTER TABLE sessions ADD COLUMN title TEXT;
      CREATE INDEX IF NOT EXISTS sessions_by_bot ON sessions (bot_id, started_at);
      ALTER TABLE notes ADD COLUMN bot_id TEXT;
      ALTER TABLE notes ADD COLUMN kinds TEXT NOT NULL DEFAULT '' CHECK (kinds IN ('', 'private', 'web', 'private,web'));
      ALTER TABLE audit ADD COLUMN bot_id TEXT;
      UPDATE notes SET bot_id = 'hermit' WHERE tainted = 1;
      CREATE INDEX IF NOT EXISTS notes_by_bot ON notes (bot_id, created_at);`,
  },
  {
    // BOT-W2 (#79 slot 18, PDR-030): in-process A2A 1.0 bus tables and signed-log task reference.
    id: 18,
    name: "a2a",
    slice: "BOT-W2",
    sql: `
      CREATE TABLE IF NOT EXISTS a2a_tasks (
        id TEXT PRIMARY KEY,
        context_id TEXT NOT NULL,
        sender_bot_id TEXT NOT NULL,
        receiver_bot_id TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN (
          'TASK_STATE_SUBMITTED','TASK_STATE_WORKING','TASK_STATE_COMPLETED','TASK_STATE_FAILED',
          'TASK_STATE_CANCELED','TASK_STATE_REJECTED','TASK_STATE_INPUT_REQUIRED','TASK_STATE_AUTH_REQUIRED'
        )),
        hop INTEGER NOT NULL CHECK (hop BETWEEN 1 AND 4),
        parent_task_id TEXT,
        reason TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS a2a_tasks_by_context ON a2a_tasks (context_id, hop, created_at);
      CREATE INDEX IF NOT EXISTS a2a_tasks_by_receiver ON a2a_tasks (receiver_bot_id, state, created_at);
      CREATE INDEX IF NOT EXISTS a2a_tasks_by_sender ON a2a_tasks (sender_bot_id, created_at);
      CREATE TABLE IF NOT EXISTS a2a_messages (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('message', 'artifact')),
        sender_bot_id TEXT NOT NULL,
        parts TEXT NOT NULL,
        reference_task_ids TEXT NOT NULL DEFAULT '[]',
        kinds TEXT NOT NULL DEFAULT '' CHECK (kinds IN ('', 'private', 'web', 'private,web')),
        created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS a2a_messages_by_task ON a2a_messages (task_id, created_at);
      ALTER TABLE audit ADD COLUMN task_id TEXT;`,
  },
  {
    // BOT-W2 (#79 slot 19, spec 6.2, 6.7 and 7): a bot's routines and their latest 20 runs. `trust` is where the words
    // came from (typed by the user, confirmed by the user, or drafted after outside text, with `taint_kind`); `rule` is
    // the parsed schedule as JSON, never the model's; `check_in_at` marks the idle check-in. The line said back is
    // rendered by code from the rule (#83). `audit.routine_id` signs which routine an entry belongs to.
    id: 19,
    name: "routines",
    slice: "BOT-W2",
    sql: `
      CREATE TABLE IF NOT EXISTS routines (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        instruction TEXT NOT NULL,
        trust TEXT NOT NULL CHECK (trust IN ('typed', 'confirmed', 'untrusted')),
        taint_kind TEXT,
        rule TEXT NOT NULL,
        words TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        paused_reason TEXT CHECK (paused_reason IS NULL OR paused_reason IN ('idle')),
        check_in_at INTEGER,
        last_run_at INTEGER,
        next_run_at INTEGER,
        created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS routines_by_bot ON routines (bot_id, created_at);
      CREATE INDEX IF NOT EXISTS routines_due ON routines (active, next_run_at);
      CREATE TABLE IF NOT EXISTS routine_runs (
        id TEXT PRIMARY KEY,
        routine_id TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('running', 'done', 'failed')),
        reason TEXT,
        changed INTEGER NOT NULL DEFAULT 0 CHECK (changed IN (0, 1)),
        model_ms INTEGER NOT NULL DEFAULT 0,
        test INTEGER NOT NULL DEFAULT 0 CHECK (test IN (0, 1)),
        started_at INTEGER NOT NULL,
        ended_at INTEGER);
      CREATE INDEX IF NOT EXISTS routine_runs_by_routine ON routine_runs (routine_id, started_at);
      ALTER TABLE audit ADD COLUMN routine_id TEXT;`,
  },
  {
    // BOT-W2 (#79 slot 20, spec 6.4 and 6.6): the cards in a bot's chat. `fields` holds code's values only (a suggestion's
    // skill, exact arguments and their hash, and the taint kind; nothing for a money or login note), never the bot's
    // words. `kinds` is what the run that made the card had read. A card stays `open` until acted on or dismissed.
    id: 20,
    name: "bot_cards",
    slice: "BOT-W2",
    sql: `
      CREATE TABLE IF NOT EXISTS bot_cards (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('suggestion', 'result', 'money_note', 'login_note', 'handoff_fold', 'routine_fold', 'check_in')),
        fields TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dismissed', 'expired')),
        kinds TEXT NOT NULL DEFAULT '' CHECK (kinds IN ('', 'private', 'web', 'private,web')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS bot_cards_by_bot ON bot_cards (bot_id, status, created_at);
      CREATE INDEX IF NOT EXISTS bot_cards_by_session ON bot_cards (session_id);`,
  },
  {
    // BOT-W2 (#79 slot 21, point 4; spec 6.1): group chats of 2 to 6 bots, the count checked in code. A group's chat is a
    // session with `group_id` set (its `bot_id` is the group's id, so no bot's `latest` or `chats` ever lists it), and
    // `chat_turns.bot_id` says which member answered, or whose code-written line it is; NULL for the user's words.
    id: 21,
    name: "bot_groups",
    slice: "BOT-W2",
    sql: `
      CREATE TABLE IF NOT EXISTS bot_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS bot_group_members (
        group_id TEXT NOT NULL, bot_id TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY (group_id, bot_id));
      CREATE INDEX IF NOT EXISTS bot_group_members_by_bot ON bot_group_members (bot_id);
      ALTER TABLE sessions ADD COLUMN group_id TEXT;
      ALTER TABLE chat_turns ADD COLUMN bot_id TEXT;
      CREATE INDEX IF NOT EXISTS chat_turns_by_bot ON chat_turns (bot_id) WHERE bot_id IS NOT NULL;`,
  },
  {
    // BOT-W2 (#79 slot 22, points 5 and 7): one row per bot and local date (`day`, YYYY-MM-DD in the phone's zone) with
    // its counters: the handoff turns the daily budget counts (#91), the routine turns, the model time on battery and
    // while charging, and the wakes. Numbers on the phone that go nowhere. `sessions.read_at` marks a chat read and
    // `bots.opened_at` when the user last opened a bot.
    id: 22,
    name: "bot_days",
    slice: "BOT-W2",
    sql: `
      CREATE TABLE IF NOT EXISTS bot_days (
        bot_id TEXT NOT NULL,
        day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        handoff_turns INTEGER NOT NULL DEFAULT 0 CHECK (handoff_turns >= 0),
        routine_turns INTEGER NOT NULL DEFAULT 0 CHECK (routine_turns >= 0),
        model_ms_battery INTEGER NOT NULL DEFAULT 0 CHECK (model_ms_battery >= 0),
        model_ms_charging INTEGER NOT NULL DEFAULT 0 CHECK (model_ms_charging >= 0),
        wakes INTEGER NOT NULL DEFAULT 0 CHECK (wakes >= 0),
        PRIMARY KEY (bot_id, day));
      ALTER TABLE sessions ADD COLUMN read_at INTEGER;
      ALTER TABLE bots ADD COLUMN opened_at INTEGER;`,
  },
  {
    // #101 (spec 6.7, #81 point 9, #79 point 6): each bot's model time by the kind of turn, for Settings' usage by bot:
    // the user's turns in the chat, handoffs and routines, wherever they ran. A later change to slot 22 takes the next
    // free number (#79 point 7). Numbers only; erased with `bot_days`.
    id: 23,
    name: "bot_usage",
    slice: "BOT-W2",
    sql: `
      ALTER TABLE bot_days ADD COLUMN model_ms_chat INTEGER NOT NULL DEFAULT 0 CHECK (model_ms_chat >= 0);
      ALTER TABLE bot_days ADD COLUMN model_ms_handoff INTEGER NOT NULL DEFAULT 0 CHECK (model_ms_handoff >= 0);
      ALTER TABLE bot_days ADD COLUMN model_ms_routine INTEGER NOT NULL DEFAULT 0 CHECK (model_ms_routine >= 0);`,
  },
];

/** Applies every migration not yet recorded, each in its own transaction. Returns the ids it applied. */
export async function migrate(sql: SqlPort, migrations: readonly Migration[] = MIGRATIONS): Promise<number[]> {
  const ids = migrations.map((m) => m.id);
  if (new Set(ids).size !== ids.length || ids.some((id, i) => i > 0 && id <= ids[i - 1]!)) {
    throw new Error("Migration ids must be unique and increasing.");
  }
  await sql.exec("CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)");
  const done = new Set((await sql.query<{ id: number }>("SELECT id FROM schema_migrations")).map((r) => r.id));
  const applied: number[] = [];
  for (const m of migrations) {
    if (done.has(m.id)) continue;
    await sql.transaction(async (tx) => {
      await tx.exec(m.sql);
      await tx.exec("INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)", [m.id, m.name, Date.now()]);
    });
    applied.push(m.id);
  }
  return applied;
}
