import { afterEach, describe, expect, test, vi } from "vitest";
import type { CompletionEngine, EngineRequest, EngineResult } from "@hermit/model";
import { serveBoost, wireRequest } from "../src/index.ts";
import { ALL, computerHello, MODEL_B, request } from "./fixtures.ts";
import { flush, memoryPair, rawPeer } from "./pipe.ts";

const ID1 = "1".repeat(32);
const ID2 = "2".repeat(32);

afterEach(() => {
  vi.restoreAllMocks();
});

/** A fake engine that streams its tokens and waits for `release` before it answers, unless told to answer at once. */
function stubEngine(opts: { tokens?: string[]; result?: EngineResult & Record<string, unknown>; hold?: boolean; fail?: Error } = {}) {
  const calls: EngineRequest[] = [];
  let release!: () => void;
  const engine: CompletionEngine = {
    async complete(req) {
      calls.push(req);
      req.onThinking?.("Thinking about lakes.");
      for (const t of opts.tokens ?? []) req.onToken?.(t);
      if (opts.hold) {
        await new Promise<void>((resolve, reject) => {
          release = resolve;
          req.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
      }
      if (opts.fail) throw opts.fail;
      return opts.result ?? { text: (opts.tokens ?? []).join(""), toolCalls: [] };
    },
  };
  return { engine, calls, release: () => release() };
}

async function serving(engine: CompletionEngine, hello = computerHello(), extra: { maxReplyTokens?: number; replayWindow?: number } = {}) {
  const { phone, computer } = memoryPair();
  const peer = rawPeer(phone);
  const server = serveBoost(computer, engine, { hello: { modelSha256: hello.modelSha256, profileId: hello.profileId, contextTokens: hello.contextTokens, capabilities: hello.capabilities }, maxReplyTokens: 512, ...extra });
  peer.send({ t: "hello", hello: computerHello() });
  await flush();
  return { peer, phone, computer, server };
}

describe("serveBoost", () => {
  test("says hello with its version, model, profile, context and flags", async () => {
    const { peer } = await serving(stubEngine().engine);
    expect(peer.got[0]).toEqual({ t: "hello", seq: 1, hello: computerHello() });
  });

  test.each([
    ["version_mismatch", { protocol: { major: 2, minor: 0 } }],
    ["model_mismatch", { modelSha256: MODEL_B }],
    ["profile_mismatch", { profileId: "other" }],
  ] as const)("refuses a phone with %s and closes", async (code, over) => {
    const { phone, computer } = memoryPair();
    const peer = rawPeer(phone);
    const stub = stubEngine();
    serveBoost(computer, stub.engine, { hello: { modelSha256: computerHello().modelSha256, profileId: "boost-test-9b", contextTokens: 32768, capabilities: ALL }, maxReplyTokens: 512 });
    peer.send({ t: "hello", hello: computerHello(over) });
    peer.send({ t: "request", id: ID1, request: wireRequest(request()) });
    await flush();
    expect(peer.got[1]).toEqual({ t: "error", seq: 2, code });
    expect(computer.closed).toBe(true);
    expect(stub.calls).toHaveLength(0);
  });

  test("a request before hello closes the session", async () => {
    const { phone, computer } = memoryPair();
    const peer = rawPeer(phone);
    const stub = stubEngine();
    serveBoost(computer, stub.engine, { hello: { modelSha256: computerHello().modelSha256, profileId: "boost-test-9b", contextTokens: 32768, capabilities: ALL }, maxReplyTokens: 512 });
    peer.send({ t: "request", id: ID1, request: wireRequest(request()) });
    await flush();
    expect(computer.closed).toBe(true);
    expect(stub.calls).toHaveLength(0);
  });

  test("answers with thinking, tokens and only the EngineResult fields, in sequence", async () => {
    const stub = stubEngine({ tokens: ["Bring ", "sandwiches."], result: { text: "Bring sandwiches.", toolCalls: [{ name: "remind", arguments: { text: "Buy bread" } }], stop: "end", stats: { generatedTokens: 2 }, raw: { prompt: "secret" } } });
    const { peer } = await serving(stub.engine);
    const wire = wireRequest(request({ thinking: { enabled: true, budgetTokens: 64 }, tools: [{ name: "remind", description: "Set a reminder", parameters: { type: "object" } }] }));
    peer.send({ t: "request", id: ID1, request: wire });
    await flush();
    expect(peer.got.slice(1)).toEqual([
      { t: "thinking", seq: 2, id: ID1, text: "Thinking about lakes." },
      { t: "token", seq: 3, id: ID1, text: "Bring " },
      { t: "token", seq: 4, id: ID1, text: "sandwiches." },
      { t: "result", seq: 5, id: ID1, result: { text: "Bring sandwiches.", toolCalls: [{ name: "remind", arguments: { text: "Buy bread" } }], stop: "end", stats: { generatedTokens: 2 } } },
    ]);
    const call = stub.calls[0]!;
    expect({ ...call, signal: undefined, onToken: undefined, onThinking: undefined }).toEqual({ ...wire, signal: undefined, onToken: undefined, onThinking: undefined });
    expect(call.signal?.aborted).toBe(false);
  });

  test("refuses a capability it lacks without calling the engine", async () => {
    const stub = stubEngine();
    const { peer } = await serving(stub.engine, computerHello({ capabilities: { ...ALL, nativeTools: false } }));
    peer.send({ t: "request", id: ID1, request: wireRequest(request({ tools: [{ name: "remind", description: "x", parameters: {} }] })) });
    await flush();
    expect(peer.got[1]).toEqual({ t: "error", seq: 2, id: ID1, code: "capability" });
    expect(stub.calls).toHaveLength(0);
  });

  test("one request at a time: a second one while busy is refused, the first goes on", async () => {
    const stub = stubEngine({ hold: true, result: { text: "done", toolCalls: [] } });
    const { peer } = await serving(stub.engine);
    peer.send({ t: "request", id: ID1, request: wireRequest(request()) });
    peer.send({ t: "request", id: ID2, request: wireRequest(request()) });
    await flush();
    expect(peer.got.at(-1)).toEqual({ t: "error", seq: 3, id: ID2, code: "busy" });
    stub.release();
    await flush();
    expect(peer.got.at(-1)).toMatchObject({ t: "result", id: ID1 });
    expect(stub.calls).toHaveLength(1);
  });

  test("a repeated request id is a replay and closes the session", async () => {
    const stub = stubEngine();
    const { peer, computer } = await serving(stub.engine);
    peer.send({ t: "request", id: ID1, request: wireRequest(request()) });
    await flush();
    peer.send({ t: "request", id: ID1, request: wireRequest(request()) });
    await flush();
    expect(computer.closed).toBe(true);
    expect(stub.calls).toHaveLength(1);
  });

  test("a reply budget over the computer's cap is refused without calling the engine", async () => {
    const stub = stubEngine();
    const { peer } = await serving(stub.engine, computerHello(), { maxReplyTokens: 256 });
    peer.send({ t: "request", id: ID1, request: wireRequest(request({ maxTokens: 257 })) });
    peer.send({ t: "request", id: ID2, request: wireRequest(request({ maxTokens: 256 })) });
    await flush();
    expect(peer.got[1]).toEqual({ t: "error", seq: 2, id: ID1, code: "too_large" });
    expect(stub.calls.map((c) => c.maxTokens)).toEqual([256]);
  });

  test("the request ids kept against replay are a bounded window", async () => {
    const stub = stubEngine();
    const { peer, computer } = await serving(stub.engine, computerHello(), { replayWindow: 2 });
    const ids = ["a", "b", "c"].map((c) => c.repeat(32));
    for (const id of ids) {
      peer.send({ t: "request", id, request: wireRequest(request()) });
      await flush();
    }
    // "a" left the window (the sequence numbers still stop a replay on this connection); "c" is still in it.
    peer.send({ t: "request", id: ids[0], request: wireRequest(request()) });
    await flush();
    expect(computer.closed).toBe(false);
    expect(stub.calls).toHaveLength(4);
    peer.send({ t: "request", id: ids[2], request: wireRequest(request()) });
    await flush();
    expect(computer.closed).toBe(true);
    expect(stub.calls).toHaveLength(4);
  });

  test("a sequence gap from the phone closes the session", async () => {
    const { peer, computer } = await serving(stubEngine().engine);
    peer.send({ t: "cancel", seq: 5, id: ID1 });
    await flush();
    expect(computer.closed).toBe(true);
  });

  test("cancel aborts the engine, stops the tokens and answers cancelled", async () => {
    const stub = stubEngine({ hold: true });
    const { peer } = await serving(stub.engine);
    peer.send({ t: "request", id: ID1, request: wireRequest(request()) });
    await flush();
    peer.send({ t: "cancel", id: ID1 });
    await flush();
    expect(stub.calls[0]!.signal?.aborted).toBe(true);
    stub.calls[0]!.onToken?.("late");
    await flush();
    expect(peer.got.at(-1)).toEqual({ t: "error", seq: 3, id: ID1, code: "cancelled" });
    expect(peer.lines.join("")).not.toContain("late");
  });

  test("an engine failure is engine_failed, and its message never leaves or reaches a log", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const stub = stubEngine({ fail: new Error("prompt was: Plan a small picnic") });
    const { peer } = await serving(stub.engine);
    peer.send({ t: "request", id: ID1, request: wireRequest(request()) });
    await flush();
    expect(peer.got.at(-1)).toEqual({ t: "error", seq: 3, id: ID1, code: "engine_failed" });
    expect(peer.lines.join("")).not.toContain("picnic");
    for (const spy of logs) expect(spy).not.toHaveBeenCalled();
  });

  test("the link closing mid-request aborts the engine", async () => {
    const stub = stubEngine({ hold: true });
    const { peer, phone, server } = await serving(stub.engine);
    peer.send({ t: "request", id: ID1, request: wireRequest(request()) });
    await flush();
    phone.close();
    await server.closed;
    expect(stub.calls[0]!.signal?.aborted).toBe(true);
  });
});
