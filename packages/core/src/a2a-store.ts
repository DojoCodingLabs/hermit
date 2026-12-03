import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { decodeReadKinds, encodeReadKinds, READ_KINDS, type ReadKind } from "./bots.ts";
import type { SqlPort } from "./ports.ts";

/**
 * In-process A2A 1.0 bus store and task lifecycle state machine (migration 18, PDR-030, spec 6.3).
 * Nothing here assumes local execution beyond the SQLite store: objects follow A2A 1.0 so V2 bindings carry them unchanged.
 */

export const MAX_A2A_HOPS = 4;

export type TaskState =
  | "TASK_STATE_SUBMITTED"
  | "TASK_STATE_WORKING"
  | "TASK_STATE_COMPLETED"
  | "TASK_STATE_FAILED"
  | "TASK_STATE_CANCELED"
  | "TASK_STATE_REJECTED"
  | "TASK_STATE_INPUT_REQUIRED"
  | "TASK_STATE_AUTH_REQUIRED";

export const TASK_STATES: readonly TaskState[] = [
  "TASK_STATE_SUBMITTED",
  "TASK_STATE_WORKING",
  "TASK_STATE_COMPLETED",
  "TASK_STATE_FAILED",
  "TASK_STATE_CANCELED",
  "TASK_STATE_REJECTED",
  "TASK_STATE_INPUT_REQUIRED",
  "TASK_STATE_AUTH_REQUIRED",
];

export const OPEN_TASK_STATES: readonly TaskState[] = [
  "TASK_STATE_SUBMITTED",
  "TASK_STATE_WORKING",
  "TASK_STATE_INPUT_REQUIRED",
  "TASK_STATE_AUTH_REQUIRED",
];

export const TERMINAL_TASK_STATES: readonly TaskState[] = [
  "TASK_STATE_COMPLETED",
  "TASK_STATE_FAILED",
  "TASK_STATE_CANCELED",
  "TASK_STATE_REJECTED",
];

const ALLOWED_TRANSITIONS: Readonly<Record<TaskState, readonly TaskState[]>> = {
  TASK_STATE_SUBMITTED: ["TASK_STATE_WORKING", "TASK_STATE_REJECTED", "TASK_STATE_CANCELED"],
  TASK_STATE_WORKING: [
    "TASK_STATE_COMPLETED",
    "TASK_STATE_FAILED",
    "TASK_STATE_CANCELED",
    "TASK_STATE_INPUT_REQUIRED",
    "TASK_STATE_AUTH_REQUIRED",
  ],
  TASK_STATE_INPUT_REQUIRED: ["TASK_STATE_WORKING", "TASK_STATE_CANCELED"],
  TASK_STATE_AUTH_REQUIRED: ["TASK_STATE_WORKING", "TASK_STATE_CANCELED"],
  TASK_STATE_COMPLETED: [],
  TASK_STATE_FAILED: [],
  TASK_STATE_CANCELED: [],
  TASK_STATE_REJECTED: [],
};

/** A2A 1.0 message role ("user" = sending side; in Hermit still bot-tainted, never the person). */
export type A2aRole = "user" | "agent";

export interface TextPart {
  text: string;
  metadata?: Record<string, unknown>;
}

export interface DataPart {
  data: Record<string, unknown>;
  mediaType?: string;
  metadata?: Record<string, unknown>;
}

export type Part = TextPart | DataPart;

export interface Message {
  messageId: string;
  taskId: string;
  contextId: string;
  senderBotId: string;
  role: A2aRole;
  parts: Part[];
  referenceTaskIds: string[];
  /** Private/web read provenance carried by the sending turn for the private-data split (#80). */
  kinds: ReadKind[];
  createdAt: number;
}

export interface Artifact {
  artifactId: string;
  taskId: string;
  senderBotId: string;
  parts: Part[];
  referenceTaskIds: string[];
  kinds: ReadKind[];
  createdAt: number;
}

export interface TaskStatus {
  state: TaskState;
  reason?: string;
  timestamp: number;
}

export interface Task {
  id: string;
  contextId: string;
  senderBotId: string;
  receiverBotId: string;
  hop: number;
  parentTaskId?: string;
  status: TaskStatus;
  artifacts: Artifact[];
  history: Message[];
  createdAt: number;
  updatedAt: number;
}

export interface SendNewTaskInput {
  id?: string;
  contextId: string;
  senderBotId: string;
  receiverBotId: string;
  parentTaskId?: string;
  messageId?: string;
  parts: readonly Part[];
  referenceTaskIds?: readonly string[];
  kinds?: readonly ReadKind[];
  /** A reason code (`REASON_CODE`), never free text: it may later reach the signed log and code-written cards. */
  reason?: string;
}

export interface SendTaskMessageInput {
  taskId: string;
  messageId?: string;
  senderBotId: string;
  parts: readonly Part[];
  referenceTaskIds?: readonly string[];
  kinds?: readonly ReadKind[];
}

export type SendInput = SendNewTaskInput | SendTaskMessageInput;

export interface AddArtifactInput {
  taskId: string;
  artifactId?: string;
  senderBotId: string;
  parts: readonly Part[];
  referenceTaskIds?: readonly string[];
  kinds?: readonly ReadKind[];
}

export type A2aErrorCode =
  | "not_found"
  | "terminal_state"
  | "invalid_transition"
  | "bad_hop"
  | "empty_parts"
  | "bad_read_kinds"
  | "missing_parent"
  | "context_mismatch"
  | "same_bot"
  | "invalid_sender"
  | "bad_reason";

export class A2aError extends Error {
  readonly code: A2aErrorCode;

  constructor(code: A2aErrorCode, message: string) {
    super(message);
    this.name = "A2aError";
    this.code = code;
  }
}

export interface A2aStore {
  send(input: SendInput): Promise<Task>;
  setState(taskId: string, nextState: TaskState, opts?: { reason?: string }): Promise<Task>;
  addArtifact(input: AddArtifactInput): Promise<Artifact>;
  get(taskId: string): Promise<Task | undefined>;
  contextTasks(contextId: string): Promise<Task[]>;
  openTasks(receiverBotId: string): Promise<Task[]>;
}

interface TaskRow {
  id: string;
  context_id: string;
  sender_bot_id: string;
  receiver_bot_id: string;
  state: TaskState;
  hop: number;
  parent_task_id: string | null;
  reason: string | null;
  created_at: number;
  updated_at: number;
}

interface MessageRow {
  id: string;
  task_id: string;
  kind: "message" | "artifact";
  sender_bot_id: string;
  parts: string;
  reference_task_ids: string;
  kinds: string;
  created_at: number;
}

/** True iff A2A 1.0 permits moving directly from `from` to `to`. */
export function canTransition(from: TaskState, to: TaskState): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

const defaultNewId = (): string => bytesToHex(randomBytes(16));

function validateParts(parts: readonly Part[]): Part[] {
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new A2aError("empty_parts", "An A2A message or artifact requires at least one part.");
  }
  return parts.map((p) => {
    if ("text" in p) return { text: p.text, ...(p.metadata ? { metadata: { ...p.metadata } } : {}) };
    return {
      data: { ...p.data },
      ...(p.mediaType ? { mediaType: p.mediaType } : {}),
      ...(p.metadata ? { metadata: { ...p.metadata } } : {}),
    };
  });
}

function validateKinds(kinds: readonly ReadKind[] | undefined): string {
  const list = kinds ?? [];
  if (!Array.isArray(list) || list.some((k) => !READ_KINDS.includes(k))) {
    throw new A2aError("bad_read_kinds", "Invalid read provenance kind on A2A message.");
  }
  return encodeReadKinds(list);
}

/** A reason is a short code such as `hop_cap` or `handoff.trip`, so model or bot words can never land in the record. */
export const REASON_CODE = /^[a-z][a-z0-9_.]{0,39}$/;

function validateReason(reason: string | undefined): string | null {
  if (reason === undefined) return null;
  if (typeof reason !== "string" || !REASON_CODE.test(reason)) {
    throw new A2aError("bad_reason", "An A2A task reason must be a reason code, not free text.");
  }
  return reason;
}

function validateParticipant(task: TaskRow, senderBotId: string): void {
  if (senderBotId !== task.sender_bot_id && senderBotId !== task.receiver_bot_id) {
    throw new A2aError("invalid_sender", "Only the task's sender or receiver may append to it.");
  }
}

function assertOpen(task: TaskRow): void {
  if (TERMINAL_TASK_STATES.includes(task.state)) {
    throw new A2aError("terminal_state", `Task ${task.id} is already terminal (${task.state}).`);
  }
}

function toMessage(task: TaskRow, r: MessageRow): Message {
  return {
    messageId: r.id,
    taskId: r.task_id,
    contextId: task.context_id,
    senderBotId: r.sender_bot_id,
    role: r.sender_bot_id === task.receiver_bot_id ? "agent" : "user",
    parts: JSON.parse(r.parts) as Part[],
    referenceTaskIds: JSON.parse(r.reference_task_ids) as string[],
    kinds: decodeReadKinds(r.kinds),
    createdAt: r.created_at,
  };
}

function toArtifact(r: MessageRow): Artifact {
  return {
    artifactId: r.id,
    taskId: r.task_id,
    senderBotId: r.sender_bot_id,
    parts: JSON.parse(r.parts) as Part[],
    referenceTaskIds: JSON.parse(r.reference_task_ids) as string[],
    kinds: decodeReadKinds(r.kinds),
    createdAt: r.created_at,
  };
}

function assembleTask(task: TaskRow, rows: readonly MessageRow[]): Task {
  const history: Message[] = [];
  const artifacts: Artifact[] = [];
  for (const r of rows) {
    if (r.kind === "artifact") artifacts.push(toArtifact(r));
    else history.push(toMessage(task, r));
  }
  return {
    id: task.id,
    contextId: task.context_id,
    senderBotId: task.sender_bot_id,
    receiverBotId: task.receiver_bot_id,
    hop: task.hop,
    ...(task.parent_task_id !== null ? { parentTaskId: task.parent_task_id } : {}),
    status: {
      state: task.state,
      ...(task.reason !== null ? { reason: task.reason } : {}),
      timestamp: task.updated_at,
    },
    artifacts,
    history,
    createdAt: task.created_at,
    updatedAt: task.updated_at,
  };
}

async function hydrateOne(q: SqlPort, row: TaskRow | undefined): Promise<Task | undefined> {
  if (!row) return undefined;
  const msgs = await q.query<MessageRow>(
    "SELECT * FROM a2a_messages WHERE task_id = ? ORDER BY created_at ASC, rowid ASC",
    [row.id],
  );
  return assembleTask(row, msgs);
}

async function hydrateMany(q: SqlPort, rows: readonly TaskRow[]): Promise<Task[]> {
  if (rows.length === 0) return [];
  const placeholders = rows.map(() => "?").join(", ");
  const msgs = await q.query<MessageRow>(
    `SELECT * FROM a2a_messages WHERE task_id IN (${placeholders}) ORDER BY created_at ASC, rowid ASC`,
    rows.map((r) => r.id),
  );
  const byTask = new Map<string, MessageRow[]>();
  for (const m of msgs) {
    const list = byTask.get(m.task_id);
    if (list) list.push(m);
    else byTask.set(m.task_id, [m]);
  }
  return rows.map((r) => assembleTask(r, byTask.get(r.id) ?? []));
}

/** Persistent A2A 1.0 task and message store backed by SQLCipher. */
export function createA2aStore(sql: SqlPort, now: () => number = Date.now, newId: () => string = defaultNewId): A2aStore {
  return {
    async send(input) {
      const parts = validateParts(input.parts);
      const kinds = validateKinds(input.kinds);
      const refs = [...(input.referenceTaskIds ?? [])];
      const reason = "taskId" in input ? null : validateReason(input.reason);

      if ("taskId" in input) {
        return sql.transaction(async (tx) => {
          const [task] = await tx.query<TaskRow>("SELECT * FROM a2a_tasks WHERE id = ?", [input.taskId]);
          if (!task) throw new A2aError("not_found", `No A2A task ${input.taskId}.`);
          assertOpen(task);
          validateParticipant(task, input.senderBotId);
          const at = now();
          await tx.exec(
            "INSERT INTO a2a_messages (id, task_id, kind, sender_bot_id, parts, reference_task_ids, kinds, created_at) VALUES (?, ?, 'message', ?, ?, ?, ?, ?)",
            [input.messageId ?? newId(), task.id, input.senderBotId, JSON.stringify(parts), JSON.stringify(refs), kinds, at],
          );
          await tx.exec("UPDATE a2a_tasks SET updated_at = ? WHERE id = ?", [at, task.id]);
          const [updated] = await tx.query<TaskRow>("SELECT * FROM a2a_tasks WHERE id = ?", [task.id]);
          return (await hydrateOne(tx, updated))!;
        });
      }

      if (input.senderBotId === input.receiverBotId) {
        throw new A2aError("same_bot", "A bot cannot open an A2A task with itself.");
      }

      return sql.transaction(async (tx) => {
        // Hop is derived in code, never taken from the caller (#81 point 4, spec 6.5).
        if (input.parentTaskId !== undefined) {
          const [parent] = await tx.query<TaskRow>("SELECT * FROM a2a_tasks WHERE id = ?", [input.parentTaskId]);
          if (!parent) throw new A2aError("missing_parent", `No parent task ${input.parentTaskId}.`);
          if (parent.context_id !== input.contextId) {
            throw new A2aError("context_mismatch", "Parent task belongs to a different contextId.");
          }
        }
        // Every task in a contextId is one more hop, with or without a parent, so a chain can't restart its count.
        const [deepest] = await tx.query<{ hop: number | null }>("SELECT MAX(hop) AS hop FROM a2a_tasks WHERE context_id = ?", [input.contextId]);
        const hop = (deepest?.hop ?? 0) + 1;
        if (hop > MAX_A2A_HOPS) {
          throw new A2aError("bad_hop", `Hop count must be between 1 and ${MAX_A2A_HOPS}.`);
        }

        const taskId = input.id ?? newId();
        const at = now();
        await tx.exec(
          "INSERT INTO a2a_tasks (id, context_id, sender_bot_id, receiver_bot_id, state, hop, parent_task_id, reason, created_at, updated_at) VALUES (?, ?, ?, ?, 'TASK_STATE_SUBMITTED', ?, ?, ?, ?, ?)",
          [taskId, input.contextId, input.senderBotId, input.receiverBotId, hop, input.parentTaskId ?? null, reason, at, at],
        );
        await tx.exec(
          "INSERT INTO a2a_messages (id, task_id, kind, sender_bot_id, parts, reference_task_ids, kinds, created_at) VALUES (?, ?, 'message', ?, ?, ?, ?, ?)",
          [input.messageId ?? newId(), taskId, input.senderBotId, JSON.stringify(parts), JSON.stringify(refs), kinds, at],
        );
        const [created] = await tx.query<TaskRow>("SELECT * FROM a2a_tasks WHERE id = ?", [taskId]);
        return (await hydrateOne(tx, created))!;
      });
    },

    async setState(taskId, nextState, opts) {
      return sql.transaction(async (tx) => {
        const [task] = await tx.query<TaskRow>("SELECT * FROM a2a_tasks WHERE id = ?", [taskId]);
        if (!task) throw new A2aError("not_found", `No A2A task ${taskId}.`);
        assertOpen(task);
        if (!canTransition(task.state, nextState)) {
          throw new A2aError("invalid_transition", `Cannot transition A2A task ${taskId} from ${task.state} to ${nextState}.`);
        }
        const at = now();
        const reason = opts && "reason" in opts ? validateReason(opts.reason) : task.reason;
        await tx.exec("UPDATE a2a_tasks SET state = ?, reason = ?, updated_at = ? WHERE id = ?", [nextState, reason, at, taskId]);
        const [updated] = await tx.query<TaskRow>("SELECT * FROM a2a_tasks WHERE id = ?", [taskId]);
        return (await hydrateOne(tx, updated))!;
      });
    },

    async addArtifact(input) {
      const parts = validateParts(input.parts);
      const kinds = validateKinds(input.kinds);
      const refs = [...(input.referenceTaskIds ?? [])];
      return sql.transaction(async (tx) => {
        const [task] = await tx.query<TaskRow>("SELECT * FROM a2a_tasks WHERE id = ?", [input.taskId]);
        if (!task) throw new A2aError("not_found", `No A2A task ${input.taskId}.`);
        assertOpen(task);
        validateParticipant(task, input.senderBotId);
        const artifactId = input.artifactId ?? newId();
        const at = now();
        await tx.exec(
          "INSERT INTO a2a_messages (id, task_id, kind, sender_bot_id, parts, reference_task_ids, kinds, created_at) VALUES (?, ?, 'artifact', ?, ?, ?, ?, ?)",
          [artifactId, task.id, input.senderBotId, JSON.stringify(parts), JSON.stringify(refs), kinds, at],
        );
        await tx.exec("UPDATE a2a_tasks SET updated_at = ? WHERE id = ?", [at, task.id]);
        const [row] = await tx.query<MessageRow>("SELECT * FROM a2a_messages WHERE id = ?", [artifactId]);
        return toArtifact(row!);
      });
    },

    async get(taskId) {
      const [row] = await sql.query<TaskRow>("SELECT * FROM a2a_tasks WHERE id = ?", [taskId]);
      return hydrateOne(sql, row);
    },

    async contextTasks(contextId) {
      const rows = await sql.query<TaskRow>(
        "SELECT * FROM a2a_tasks WHERE context_id = ? ORDER BY hop ASC, created_at ASC, rowid ASC",
        [contextId],
      );
      return hydrateMany(sql, rows);
    },

    async openTasks(receiverBotId) {
      const placeholders = OPEN_TASK_STATES.map(() => "?").join(", ");
      const rows = await sql.query<TaskRow>(
        `SELECT * FROM a2a_tasks WHERE receiver_bot_id = ? AND state IN (${placeholders}) ORDER BY created_at ASC, rowid ASC`,
        [receiverBotId, ...OPEN_TASK_STATES],
      );
      return hydrateMany(sql, rows);
    },
  };
}
