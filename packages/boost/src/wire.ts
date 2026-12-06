// The Boost wire protocol (#54, decided 2026-12-05): newline-delimited JSON over the paired secret stream, one line
// per message, 512 KiB at most. Each side says hello first; after that the phone sends requests and cancels, and the
// computer sends thinking, tokens, a result or an error. Every message carries a per-direction sequence that starts at
// 1 and only goes up by one. Only EngineRequest and EngineResult fields cross: no names, contacts, session or bot ids,
// log entries or keys. Pure code behind a byte-stream port, shaped like packages/payments/src/wallet-ipc.ts.
import type { EngineRequest, EngineResult, EngineStats } from "@hermit/model";
import { BOOST_CODES, BoostError, type BoostCode } from "./errors.ts";

export const BOOST_PROTOCOL = { major: 1, minor: 0 } as const;
export const MAX_BOOST_LINE_BYTES = 512 * 1024;
/** One tool call's arguments, as JSON, at most: anything bigger is refused before it can reach decide(). */
export const MAX_TOOL_ARGS_BYTES = 64 * 1024;
/** Decision 5: no hello from the computer within this ends the attempt. */
export const CONNECT_TIMEOUT_MS = 10_000;
/** Decision 5: no token (or thinking, or the end) within this ends the turn. */
export const TOKEN_TIMEOUT_MS = 30_000;

/** The duplex byte stream Boost runs over: the paired secret stream on the phone and on the computer (#63). */
export interface BoostStream {
  write(bytes: Uint8Array): void;
  onData(listener: (chunk: Uint8Array) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

export interface BoostCapabilities {
  thinking: boolean;
  jsonSchema: boolean;
  nativeTools: boolean;
  promptCache: boolean;
}

export interface BoostHello {
  protocol: { major: number; minor: number };
  modelSha256: string;
  profileId: string;
  contextTokens: number;
  capabilities: BoostCapabilities;
}

/** An EngineRequest without what can't or mustn't cross: the callbacks and the stop signal. */
export type WireRequest = Omit<EngineRequest, "signal" | "onToken" | "onThinking">;

/** The codes the computer may send in an `error`. */
export const WIRE_ERRORS = ["version_mismatch", "model_mismatch", "profile_mismatch", "capability", "busy", "too_large", "engine_failed", "protocol", "cancelled"] as const;
export type WireErrorCode = (typeof WIRE_ERRORS)[number];

export type PhoneMessage =
  | { t: "hello"; seq: number; hello: BoostHello }
  | { t: "request"; seq: number; id: string; request: WireRequest }
  | { t: "cancel"; seq: number; id: string };

export type ComputerMessage =
  | { t: "hello"; seq: number; hello: BoostHello }
  | { t: "thinking"; seq: number; id: string; text: string }
  | { t: "token"; seq: number; id: string; text: string }
  | { t: "result"; seq: number; id: string; result: EngineResult }
  | { t: "error"; seq: number; id?: string; code: WireErrorCode };

export type BoostMessage = PhoneMessage | ComputerMessage;

/** A message before its sequence number is given. */
export type Unsequenced<M> = M extends unknown ? Omit<M, "seq"> : never;

const REQUEST_ID = /^[0-9a-f]{32}$/;
const SHA256 = /^[0-9a-f]{64}$/;

function bad(what: string): never {
  throw new BoostError("protocol", what);
}

/**
 * Splits a byte stream into UTF-8 lines; a partial line, or a character cut in two, waits for the next chunk. The
 * unfinished pieces stay in a list with a running total: each chunk is scanned once, pieces are joined only when a
 * newline ends the line, and the total is checked against the limit before anything is allocated.
 */
export function createLineSplitter(maxLineBytes = MAX_BOOST_LINE_BYTES): (chunk: Uint8Array) => string[] {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pieces: Uint8Array[] = [];
  let total = 0;
  const tooLong = () => {
    pieces = [];
    total = 0;
    return new BoostError("line_too_long", `A Boost line passed ${maxLineBytes} bytes.`);
  };
  return (chunk) => {
    const lines: string[] = [];
    let start = 0;
    for (let nl = chunk.indexOf(0x0a); nl !== -1; nl = chunk.indexOf(0x0a, start)) {
      if (total + (nl - start) > maxLineBytes) throw tooLong();
      let line: Uint8Array;
      if (pieces.length === 0) line = chunk.subarray(start, nl);
      else {
        line = new Uint8Array(total + (nl - start));
        let at = 0;
        for (const p of pieces) {
          line.set(p, at);
          at += p.length;
        }
        line.set(chunk.subarray(start, nl), at);
        pieces = [];
        total = 0;
      }
      if (line.length > 0) {
        try {
          lines.push(decoder.decode(line));
        } catch {
          bad("A line is not UTF-8.");
        }
      }
      start = nl + 1;
    }
    if (start < chunk.length) {
      if (total + (chunk.length - start) > maxLineBytes) throw tooLong();
      pieces.push(chunk.slice(start));
      total += chunk.length - start;
    }
    return lines;
  };
}

const encoder = new TextEncoder();

/** One message as one line. Refused before it is sent when it passes the line limit. */
export function encodeMessage(msg: BoostMessage): Uint8Array {
  const bytes = encoder.encode(JSON.stringify(msg) + "\n");
  if (bytes.length - 1 > MAX_BOOST_LINE_BYTES) throw new BoostError("too_large", "The message passes the Boost line limit.");
  return bytes;
}

/** Each direction's sequence starts at 1 and goes up by one: a duplicate, a gap or a step back is refused. */
export function createSequenceCheck(): (seq: number) => void {
  let last = 0;
  return (seq) => {
    if (seq !== last + 1) bad("Out of order.");
    last = seq;
  };
}

/** Why a peer's hello is refused, or null. Only the major version must match; the model and profile must too. */
export function checkHello(own: BoostHello, peer: BoostHello): Extract<BoostCode, "version_mismatch" | "model_mismatch" | "profile_mismatch"> | null {
  if (peer.protocol.major !== own.protocol.major) return "version_mismatch";
  if (peer.modelSha256 !== own.modelSha256) return "model_mismatch";
  if (peer.profileId !== own.profileId) return "profile_mismatch";
  return null;
}

/** The first flag a request needs that the computer lacks, or null. */
export function missingCapability(req: WireRequest, caps: BoostCapabilities): keyof BoostCapabilities | null {
  if (req.thinking.enabled && !caps.thinking) return "thinking";
  if (req.jsonSchema !== undefined && !caps.jsonSchema) return "jsonSchema";
  if (req.tools?.length && !caps.nativeTools) return "nativeTools";
  if ((req.cacheKey !== undefined || req.prefill) && !caps.promptCache) return "promptCache";
  return null;
}

/** Copies only EngineRequest's fields, field by field. The cache key is replaced by `cacheToken`, or dropped. */
export function wireRequest(req: EngineRequest, cacheToken?: string): WireRequest {
  const out: WireRequest = {
    messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
    thinking: req.thinking.budgetTokens === undefined ? { enabled: req.thinking.enabled } : { enabled: req.thinking.enabled, budgetTokens: req.thinking.budgetTokens },
    sampling: { temperature: req.sampling.temperature, topP: req.sampling.topP, topK: req.sampling.topK, ...(req.sampling.presencePenalty === undefined ? {} : { presencePenalty: req.sampling.presencePenalty }) },
    maxTokens: req.maxTokens,
  };
  if (req.jsonSchema !== undefined) out.jsonSchema = req.jsonSchema;
  if (req.tools !== undefined) out.tools = req.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
  if (req.toolChoice !== undefined) out.toolChoice = req.toolChoice;
  if (cacheToken !== undefined && req.cacheKey !== undefined) out.cacheKey = cacheToken;
  if (req.prefill !== undefined) out.prefill = req.prefill;
  if (req.longForm !== undefined) out.longForm = req.longForm;
  return out;
}

// Decoding: every field is checked, and a field nobody listed is refused, so nothing extra can ride along.

type Obj = Record<string, unknown>;

function obj(v: unknown, keys: readonly string[], required: readonly string[] = keys): Obj {
  if (v === null || typeof v !== "object" || Array.isArray(v)) bad("Expected an object.");
  const o = v as Obj;
  for (const k of Object.keys(o)) if (!keys.includes(k)) bad(`Unexpected field ${k}.`);
  for (const k of required) if (o[k] === undefined) bad(`Missing field ${k}.`);
  return o;
}
const isStr = (v: unknown): v is string => typeof v === "string";
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
function need(ok: boolean, what: string): void {
  if (!ok) bad(what);
}
const isJsonObject = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v);

function hello(v: unknown): BoostHello {
  const h = obj(v, ["protocol", "modelSha256", "profileId", "contextTokens", "capabilities"]);
  const p = obj(h.protocol, ["major", "minor"]);
  need(isCount(p.major) && isCount(p.minor), "Bad version.");
  need(isStr(h.modelSha256) && SHA256.test(h.modelSha256), "Bad model hash.");
  need(isStr(h.profileId) && h.profileId.length > 0 && h.profileId.length <= 128, "Bad profile id.");
  need(isCount(h.contextTokens) && (h.contextTokens as number) > 0, "Bad context size.");
  const c = obj(h.capabilities, ["thinking", "jsonSchema", "nativeTools", "promptCache"]);
  need(Object.values(c).every(isBool), "Bad capability flag.");
  return h as unknown as BoostHello;
}

const REQUEST_KEYS = ["messages", "jsonSchema", "tools", "toolChoice", "thinking", "sampling", "maxTokens", "cacheKey", "prefill", "longForm"];

function request(v: unknown): WireRequest {
  const r = obj(v, REQUEST_KEYS, ["messages", "thinking", "sampling", "maxTokens"]);
  need(Array.isArray(r.messages), "Bad messages.");
  for (const m of r.messages as unknown[]) {
    const mm = obj(m, ["role", "content"]);
    need(["system", "user", "assistant", "tool"].includes(mm.role as string) && isStr(mm.content), "Bad message.");
  }
  if (r.jsonSchema !== undefined) need(isJsonObject(r.jsonSchema), "Bad schema.");
  if (r.tools !== undefined) {
    need(Array.isArray(r.tools), "Bad tools.");
    for (const t of r.tools as unknown[]) {
      const tt = obj(t, ["name", "description", "parameters"]);
      need(isStr(tt.name) && isStr(tt.description) && isJsonObject(tt.parameters), "Bad tool.");
    }
  }
  if (r.toolChoice !== undefined) need(["auto", "required", "none"].includes(r.toolChoice as string), "Bad tool choice.");
  const th = obj(r.thinking, ["enabled", "budgetTokens"], ["enabled"]);
  need(isBool(th.enabled) && (th.budgetTokens === undefined || isCount(th.budgetTokens)), "Bad thinking.");
  const s = obj(r.sampling, ["temperature", "topP", "topK", "presencePenalty"], ["temperature", "topP", "topK"]);
  need(isNum(s.temperature) && isNum(s.topP) && isNum(s.topK) && (s.presencePenalty === undefined || isNum(s.presencePenalty)), "Bad sampling.");
  need(isCount(r.maxTokens) && (r.maxTokens as number) > 0, "Bad token budget.");
  // Decision 7: the cache key on the wire is a random per-session token, never a bot or session id.
  if (r.cacheKey !== undefined) need(isStr(r.cacheKey) && REQUEST_ID.test(r.cacheKey), "The cache key is not a random token.");
  if (r.prefill !== undefined) need(isBool(r.prefill), "Bad prefill.");
  if (r.longForm !== undefined) need(isBool(r.longForm), "Bad long form.");
  return r as unknown as WireRequest;
}

const STATS_KEYS: ReadonlyArray<keyof EngineStats> = ["tokensPerSecond", "promptTokensPerSecond", "timeToFirstTokenMs", "promptTokens", "generatedTokens"];

function result(v: unknown): EngineResult {
  const r = obj(v, ["text", "toolCalls", "stop", "stats"], ["text", "toolCalls"]);
  need(isStr(r.text) && Array.isArray(r.toolCalls), "Bad result.");
  for (const c of r.toolCalls as unknown[]) {
    const cc = obj(c, ["name", "arguments"]);
    need(isStr(cc.name), "Bad tool call.");
    // The arguments go to the phone's repair and decide(): a plain JSON object of bounded size, nothing else.
    need(isJsonObject(cc.arguments), "Tool call arguments are not an object.");
    need(encoder.encode(JSON.stringify(cc.arguments)).length <= MAX_TOOL_ARGS_BYTES, "Tool call arguments are too large.");
  }
  if (r.stop !== undefined) need(["end", "length", "cancelled"].includes(r.stop as string), "Bad stop.");
  if (r.stats !== undefined) {
    const st = obj(r.stats, STATS_KEYS, []);
    need(Object.values(st).every((n) => isNum(n) && n >= 0), "Bad stats.");
  }
  return r as unknown as EngineResult;
}

/** Parses and checks one line from `from`. Anything malformed, unknown or from the wrong side is refused. */
export function decodeMessage(line: string, from: "phone"): PhoneMessage;
export function decodeMessage(line: string, from: "computer"): ComputerMessage;
export function decodeMessage(line: string, from: "phone" | "computer"): BoostMessage;
export function decodeMessage(line: string, from: "phone" | "computer"): BoostMessage {
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    bad("Not JSON.");
  }
  const head = obj(v, ["t", "seq", "id", "hello", "request", "text", "result", "code"], ["t", "seq"]);
  need(Number.isSafeInteger(head.seq) && (head.seq as number) > 0, "Bad sequence.");
  const id = () => need(isStr(head.id) && REQUEST_ID.test(head.id), "Bad request id.");
  const t = head.t;
  if (t === "hello") {
    obj(v, ["t", "seq", "hello"]);
    return { t, seq: head.seq as number, hello: hello(head.hello) };
  }
  if (from === "phone") {
    if (t === "request") {
      obj(v, ["t", "seq", "id", "request"]);
      id();
      return { t, seq: head.seq as number, id: head.id as string, request: request(head.request) };
    }
    if (t === "cancel") {
      obj(v, ["t", "seq", "id"]);
      id();
      return { t, seq: head.seq as number, id: head.id as string };
    }
    return bad("Not a phone message.");
  }
  if (t === "token" || t === "thinking") {
    obj(v, ["t", "seq", "id", "text"]);
    id();
    need(isStr(head.text), "Bad text.");
    return { t, seq: head.seq as number, id: head.id as string, text: head.text as string };
  }
  if (t === "result") {
    obj(v, ["t", "seq", "id", "result"]);
    id();
    return { t, seq: head.seq as number, id: head.id as string, result: result(head.result) };
  }
  if (t === "error") {
    obj(v, ["t", "seq", "id", "code"], ["t", "seq", "code"]);
    if (head.id !== undefined) id();
    need((WIRE_ERRORS as readonly unknown[]).includes(head.code), "Unknown error code.");
    const msg: ComputerMessage = { t, seq: head.seq as number, code: head.code as WireErrorCode };
    return head.id === undefined ? msg : { ...msg, id: head.id as string };
  }
  return bad("Not a computer message.");
}

/** A wire error code as the phone's error code. "cancelled" never reaches a caller: the phone already stopped. */
export function codeOfWire(code: WireErrorCode): BoostCode {
  return code === "cancelled" ? "stopped" : (BOOST_CODES as readonly string[]).includes(code) ? (code as BoostCode) : "protocol";
}
