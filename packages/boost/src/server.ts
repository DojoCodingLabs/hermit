// The computer's side (#54): answers the phone's requests with any CompletionEngine, one at a time. It runs no tool
// call, keeps nothing past the session, and logs nothing: a failure crosses as a code, never as its message.
import type { CompletionEngine, EngineResult } from "@hermit/model";
import { BoostError } from "./errors.ts";
import {
  BOOST_PROTOCOL,
  checkHello,
  createLineSplitter,
  createSequenceCheck,
  decodeMessage,
  encodeMessage,
  missingCapability,
  type BoostHello,
  type BoostStream,
  type ComputerMessage,
  type Unsequenced,
} from "./wire.ts";

export interface BoostServerOptions {
  /** What this computer serves; the protocol version is the package's own. */
  hello: Omit<BoostHello, "protocol">;
  /** Decision 6: a request asking for more reply tokens than this is refused. */
  maxReplyTokens: number;
  /** How many recent request ids are kept against replay across reconnects. Defaults to REPLAY_WINDOW. */
  replayWindow?: number;
}

/** Sequences already refuse a replay within a connection; this window only has to cover recent ids. */
export const REPLAY_WINDOW = 256;

export interface BoostServer {
  /** Settles when the session ends, for any reason. */
  readonly closed: Promise<void>;
  close(): void;
}

/** Only EngineResult's fields cross back, so nothing else an engine returns (a raw prompt, a log) leaves. */
function wireResult(r: EngineResult): EngineResult {
  const out: EngineResult = { text: r.text, toolCalls: r.toolCalls.map((c) => ({ name: c.name, arguments: c.arguments })) };
  if (r.stop !== undefined) out.stop = r.stop;
  if (r.stats !== undefined) out.stats = { ...r.stats };
  return out;
}

export function serveBoost(stream: BoostStream, engine: CompletionEngine, options: BoostServerOptions): BoostServer {
  const own: BoostHello = { protocol: { ...BOOST_PROTOCOL }, ...options.hello };
  const split = createLineSplitter();
  const checkSeq = createSequenceCheck();
  /** Decision 10: a request id is used once per session; a repeat is a replay. */
  const seen = new Set<string>();
  const window = options.replayWindow ?? REPLAY_WINDOW;
  const remember = (id: string) => {
    seen.add(id);
    // A Set iterates in insertion order, so the first entry is the oldest.
    if (seen.size > window) seen.delete(seen.values().next().value!);
  };
  let seq = 0;
  let greeted = false;
  let ended = false;
  let current: { id: string; stop: AbortController } | null = null;
  let markClosed!: () => void;
  const closed = new Promise<void>((resolve) => (markClosed = resolve));

  const send = (msg: Unsequenced<ComputerMessage>) => {
    if (ended) return;
    const bytes = encodeMessage({ ...msg, seq: seq + 1 } as ComputerMessage);
    seq++;
    stream.write(bytes);
  };

  const end = () => {
    if (ended) return;
    ended = true;
    current?.stop.abort();
    current = null;
    stream.close();
    markClosed();
  };

  const run = async (id: string, request: Parameters<CompletionEngine["complete"]>[0]) => {
    const stop = new AbortController();
    const mine = { id, stop };
    current = mine;
    const live = () => current === mine && !stop.signal.aborted && !ended;
    let reply: Unsequenced<ComputerMessage>;
    try {
      const result = await engine.complete({
        ...request,
        signal: stop.signal,
        onToken: (text) => {
          if (live()) send({ t: "token", id, text });
        },
        onThinking: (text) => {
          if (live()) send({ t: "thinking", id, text });
        },
      });
      reply = stop.signal.aborted ? { t: "error", id, code: "cancelled" } : { t: "result", id, result: wireResult(result) };
    } catch {
      reply = { t: "error", id, code: stop.signal.aborted ? "cancelled" : "engine_failed" };
    }
    if (current === mine) current = null;
    try {
      send(reply);
    } catch {
      // A result over the line limit: the phone hears a failure, not a cut answer.
      send({ t: "error", id, code: "engine_failed" });
    }
  };

  const handle = (line: string) => {
    const msg = decodeMessage(line, "phone");
    checkSeq(msg.seq);
    if (msg.t === "hello") {
      if (greeted) throw new BoostError("protocol", "A second hello.");
      const refused = checkHello(own, msg.hello);
      if (refused) {
        send({ t: "error", code: refused });
        return end();
      }
      greeted = true;
      return;
    }
    if (!greeted) throw new BoostError("protocol", "A message before hello.");
    if (msg.t === "cancel") {
      if (current?.id === msg.id) current.stop.abort();
      return;
    }
    if (seen.has(msg.id)) throw new BoostError("protocol", "A repeated request id.");
    remember(msg.id);
    if (current) return send({ t: "error", id: msg.id, code: "busy" });
    if (msg.request.maxTokens > options.maxReplyTokens) return send({ t: "error", id: msg.id, code: "too_large" });
    if (missingCapability(msg.request, own.capabilities)) return send({ t: "error", id: msg.id, code: "capability" });
    void run(msg.id, msg.request);
  };

  stream.onData((chunk) => {
    if (ended) return;
    try {
      for (const line of split(chunk)) {
        handle(line);
        if (ended) return;
      }
    } catch {
      end();
    }
  });
  stream.onClose(end);
  send({ t: "hello", hello: own });

  return { closed, close: end };
}
