// An in-memory duplex byte stream for the tests: what one end writes, the other receives on a later microtask, in
// order. Closing either end closes both, after what was already written arrives (like ending a socket). Pairing and the real transport (#63) are out of scope here.
import type { BoostStream } from "../src/index.ts";

export interface TestEnd extends BoostStream {
  readonly closed: boolean;
}

export function memoryPair(): { phone: TestEnd; computer: TestEnd } {
  const make = () => {
    const data: Array<(chunk: Uint8Array) => void> = [];
    const close: Array<() => void> = [];
    return { data, close };
  };
  const a = make();
  const b = make();
  let closed = false;
  let gone = false;
  const shut = () => {
    if (closed) return;
    closed = true;
    queueMicrotask(() => {
      gone = true;
      for (const l of [...a.close, ...b.close]) l();
    });
  };
  const end = (self: ReturnType<typeof make>, other: ReturnType<typeof make>): TestEnd => ({
    get closed() {
      return closed;
    },
    write(bytes) {
      if (closed) throw new Error("closed");
      const copy = bytes.slice();
      queueMicrotask(() => {
        if (!gone) for (const l of other.data) l(copy);
      });
    },
    onData(listener) {
      self.data.push(listener);
    },
    onClose(listener) {
      self.close.push(listener);
    },
    close: shut,
  });
  return { phone: end(a, b), computer: end(b, a) };
}

/** Drive one end by hand: every message it received, parsed, and a way to write raw messages. */
export function rawPeer(end: TestEnd) {
  const got: Array<Record<string, unknown>> = [];
  const lines: string[] = [];
  let pending = "";
  const dec = new TextDecoder();
  end.onData((chunk) => {
    pending += dec.decode(chunk);
    const parts = pending.split("\n");
    pending = parts.pop()!;
    for (const p of parts) {
      lines.push(p);
      got.push(JSON.parse(p));
    }
  });
  let seq = 0;
  const enc = new TextEncoder();
  return {
    got,
    lines,
    /** Writes one message with the next sequence number, unless the message carries its own. */
    send(msg: Record<string, unknown>) {
      const body = "seq" in msg ? msg : { ...msg, seq: ++seq };
      end.write(enc.encode(JSON.stringify(body) + "\n"));
    },
    raw(text: string) {
      end.write(enc.encode(text));
    },
  };
}

/** Lets queued microtasks (and the promises they settle) run. */
export async function flush(times = 10): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}
