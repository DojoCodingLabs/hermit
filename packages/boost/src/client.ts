// The phone's side (#54): a CompletionEngine that runs each request on the paired computer. The phone still builds
// every prompt and runs the loop, the router and the cage; this only completes. A refusal, a timeout or a lost link
// ends the session as boost_unavailable (CT-04), and the phone can run the turn itself.
import type { CompletionEngine, EngineRequest, EngineResult } from "@hermit/model";
import { BoostError, type BoostCode } from "./errors.ts";
import {
  BOOST_PROTOCOL,
  checkHello,
  codeOfWire,
  CONNECT_TIMEOUT_MS,
  createLineSplitter,
  createSequenceCheck,
  decodeMessage,
  encodeMessage,
  missingCapability,
  TOKEN_TIMEOUT_MS,
  wireRequest,
  type BoostCapabilities,
  type BoostHello,
  type BoostStream,
  type PhoneMessage,
  type Unsequenced,
} from "./wire.ts";

/** One entry of the phone's pinned Boost profile list: the computer must run exactly this model and profile. */
export interface BoostProfile {
  id: string;
  modelSha256: string;
  contextTokens: number;
  /** Decision 6: no request asks for more reply tokens than this. */
  maxReplyTokens: number;
}

/** One reply's caps (token and thinking events together): a computer that streams past them is broken or hostile. */
export const MAX_REPLY_EVENTS = 16_384;
export const MAX_REPLY_CHARS = 1024 * 1024;

export interface BoostClientOptions {
  limits?: { replyEvents: number; replyChars: number };
  profile: BoostProfile;
  /** What this phone may ask of the computer. */
  capabilities: BoostCapabilities;
  /** Defaults to the platform CSPRNG. */
  randomBytes?: (n: number) => Uint8Array;
}

export interface BoostEngine extends CompletionEngine {
  /** The computer's hello, once checked. Rejects with the reason the session ended. */
  readonly ready: Promise<BoostHello>;
  close(): void;
}

interface Turn {
  id: string;
  events: number;
  chars: number;
  req: EngineRequest;
  resolve(r: EngineResult): void;
  reject(e: BoostError): void;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function boostEngine(stream: BoostStream, options: BoostClientOptions): BoostEngine {
  const random = options.randomBytes ?? ((n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n)));
  const token = () => hex(random(16));
  const limits = options.limits ?? { replyEvents: MAX_REPLY_EVENTS, replyChars: MAX_REPLY_CHARS };
  const own: BoostHello = {
    protocol: { ...BOOST_PROTOCOL },
    modelSha256: options.profile.modelSha256,
    profileId: options.profile.id,
    contextTokens: options.profile.contextTokens,
    capabilities: { ...options.capabilities },
  };
  const split = createLineSplitter();
  const checkSeq = createSequenceCheck();
  /** Decision 7: each local cache key maps to a random token for this session only. */
  const cacheTokens = new Map<string, string>();
  /** Requests the phone stopped: whatever the computer still sends for them is ignored until it ends them. */
  const cancelled = new Set<string>();
  /** Calls waiting for the computer to end the requests the phone stopped (decision 6: one at a time). */
  let drained: Array<() => void> = [];
  const wake = () => {
    const waiting = drained;
    drained = [];
    for (const w of waiting) w();
  };
  let seq = 0;
  let peer: BoostHello | null = null;
  let failed: BoostError | null = null;
  let turn: Turn | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const connectTimer = setTimeout(() => fail("connect_timeout"), CONNECT_TIMEOUT_MS);

  let settleReady!: { resolve(h: BoostHello): void; reject(e: BoostError): void };
  const ready = new Promise<BoostHello>((resolve, reject) => (settleReady = { resolve, reject }));
  ready.catch(() => {});

  /** The sequence moves only once the line is built, so a message refused for size leaves no gap. */
  const send = (msg: Unsequenced<PhoneMessage>) => {
    const bytes = encodeMessage({ ...msg, seq: seq + 1 } as PhoneMessage);
    seq++;
    stream.write(bytes);
  };

  const fail = (code: BoostCode) => {
    if (failed) return;
    failed = new BoostError(code);
    clearTimeout(connectTimer);
    clearTimeout(idle);
    settleReady.reject(failed);
    wake();
    const t = turn;
    turn = null;
    t?.reject(failed);
    stream.close();
  };

  const armIdle = () => {
    clearTimeout(idle);
    idle = setTimeout(() => fail("token_timeout"), TOKEN_TIMEOUT_MS);
  };

  const finish = (t: Turn, outcome: { result: EngineResult } | { error: BoostError }) => {
    if (turn !== t) return;
    turn = null;
    clearTimeout(idle);
    if ("result" in outcome) t.resolve(outcome.result);
    else t.reject(outcome.error);
  };

  const handle = (line: string) => {
    const msg = decodeMessage(line, "computer");
    checkSeq(msg.seq);
    if (msg.t === "hello") {
      if (peer) throw new BoostError("protocol", "A second hello.");
      const refused = checkHello(own, msg.hello);
      if (refused) return fail(refused);
      peer = msg.hello;
      clearTimeout(connectTimer);
      settleReady.resolve(peer);
      return;
    }
    if (msg.t === "error" && msg.id === undefined) return fail(codeOfWire(msg.code));
    if (!peer) throw new BoostError("protocol", "A message before hello.");
    const id = msg.id!;
    if (cancelled.has(id)) {
      if (msg.t === "result" || msg.t === "error") {
        cancelled.delete(id);
        if (!cancelled.size && !turn) clearTimeout(idle);
        if (!cancelled.size) wake();
      }
      return;
    }
    const t = turn;
    if (!t || t.id !== id) throw new BoostError("protocol", "A message for no request.");
    armIdle();
    if (msg.t === "token" || msg.t === "thinking") {
      t.events += 1;
      t.chars += msg.text.length;
      if (t.events > limits.replyEvents || t.chars > limits.replyChars) return fail("too_large");
    }
    if (msg.t === "token") t.req.onToken?.(msg.text);
    else if (msg.t === "thinking") t.req.onThinking?.(msg.text);
    else if (msg.t === "result") finish(t, { result: msg.result });
    else finish(t, { error: new BoostError(codeOfWire(msg.code)) });
  };

  stream.onData((chunk) => {
    if (failed) return;
    try {
      for (const line of split(chunk)) {
        handle(line);
        if (failed) return;
      }
    } catch (err) {
      fail(err instanceof BoostError ? err.code : "protocol");
    }
  });
  stream.onClose(() => fail("closed"));
  send({ t: "hello", hello: own });

  return {
    ready,
    close: () => fail("closed"),
    async complete(req) {
      if (failed) throw failed;
      if (req.signal?.aborted) throw new BoostError("stopped");
      const hello = await ready;
      if (req.signal?.aborted) throw new BoostError("stopped");
      while (cancelled.size && !failed && !turn) await new Promise<void>((r) => drained.push(r));
      if (failed) throw failed;
      if (req.signal?.aborted) throw new BoostError("stopped");
      if (turn) throw new BoostError("busy", "One request at a time.");
      let cacheToken: string | undefined;
      if (req.cacheKey !== undefined && hello.capabilities.promptCache) {
        cacheToken = cacheTokens.get(req.cacheKey) ?? token();
        cacheTokens.set(req.cacheKey, cacheToken);
      }
      const wire = wireRequest({ ...req, maxTokens: Math.min(req.maxTokens, options.profile.maxReplyTokens) }, cacheToken);
      const missing = missingCapability(wire, hello.capabilities) ?? missingCapability(wire, own.capabilities);
      if (missing) throw new BoostError("capability", `The request needs ${missing}.`);
      const id = token();
      return new Promise<EngineResult>((resolve, reject) => {
        const signal = req.signal;
        const onStop = () => {
          if (turn !== t) return;
          cancelled.add(id);
          finish(t, { error: new BoostError("stopped") });
          try {
            send({ t: "cancel", id });
          } catch {
            return fail("closed");
          }
          // The computer must still end the stopped request in time, or it is gone.
          armIdle();
        };
        const t: Turn = {
          id,
          events: 0,
          chars: 0,
          req,
          resolve: (r) => {
            signal?.removeEventListener("abort", onStop);
            resolve(r);
          },
          reject: (e) => {
            signal?.removeEventListener("abort", onStop);
            reject(e);
          },
        };
        try {
          send({ t: "request", id, request: wire });
        } catch (err) {
          reject(err instanceof BoostError ? err : new BoostError("closed"));
          if (!(err instanceof BoostError)) fail("closed");
          return;
        }
        turn = t;
        signal?.addEventListener("abort", onStop, { once: true });
        armIdle();
      });
    },
  };
}
