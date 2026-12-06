import { afterEach, describe, expect, test, vi } from "vitest";
import { boostEngine, BoostError, CONNECT_TIMEOUT_MS, MAX_REPLY_CHARS, MAX_REPLY_EVENTS, TOKEN_TIMEOUT_MS, type BoostClientOptions } from "../src/index.ts";
import { ALL, computerHello, HEX32, MODEL_A, MODEL_B, PROFILE, request } from "./fixtures.ts";
import { flush, memoryPair, rawPeer } from "./pipe.ts";

afterEach(() => {
  vi.useRealTimers();
});

/** A phone engine and a hand-driven computer that has already said hello. */
async function connected(over: Partial<BoostClientOptions> = {}, hello = computerHello()) {
  const { phone, computer } = memoryPair();
  const peer = rawPeer(computer);
  const engine = boostEngine(phone, { profile: PROFILE, capabilities: ALL, ...over });
  peer.send({ t: "hello", hello });
  await flush();
  return { engine, peer, phone, computer };
}

async function failure(p: Promise<unknown>): Promise<BoostError> {
  const err = await p.then(
    () => {
      throw new Error("resolved");
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BoostError);
  return err as BoostError;
}

describe("hello (decision 3)", () => {
  test("the phone says hello first: version, model, profile, context and flags, nothing else", async () => {
    const { peer } = await connected();
    expect(peer.got[0]).toEqual({
      t: "hello",
      seq: 1,
      hello: { protocol: { major: 1, minor: 0 }, modelSha256: MODEL_A, profileId: PROFILE.id, contextTokens: PROFILE.contextTokens, capabilities: ALL },
    });
    expect(peer.got).toHaveLength(1);
  });

  test.each([
    ["version_mismatch", { protocol: { major: 2, minor: 0 } }],
    ["model_mismatch", { modelSha256: MODEL_B }],
    ["profile_mismatch", { profileId: "boost-other" }],
  ] as const)("refuses a computer with %s and asks to update Boost", async (code, over) => {
    const { engine, phone } = await connected({}, computerHello(over));
    const err = await failure(engine.complete(request()));
    expect(err.code).toBe(code);
    expect(err.outcome).toBe("boost_unavailable");
    expect(err.update).toBe(true);
    await flush();
    expect(phone.closed).toBe(true);
  });

  test("a refusal from the computer ends the session with its code", async () => {
    const { phone, computer } = memoryPair();
    const peer = rawPeer(computer);
    const engine = boostEngine(phone, { profile: PROFILE, capabilities: ALL });
    peer.send({ t: "error", code: "model_mismatch" });
    expect((await failure(engine.ready)).code).toBe("model_mismatch");
  });

  test("no hello within 10 s is boost_unavailable", async () => {
    vi.useFakeTimers();
    const { phone } = memoryPair();
    const engine = boostEngine(phone, { profile: PROFILE, capabilities: ALL });
    const pending = failure(engine.complete(request()));
    await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS - 1);
    expect(phone.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const err = await pending;
    expect(CONNECT_TIMEOUT_MS).toBe(10_000);
    expect([err.code, err.outcome, err.update]).toEqual(["connect_timeout", "boost_unavailable", false]);
  });
});

describe("a turn", () => {
  test("streams tokens and thinking and resolves the result with tool calls unexecuted", async () => {
    const { engine, peer } = await connected();
    const tokens: string[] = [];
    const thoughts: string[] = [];
    const done = engine.complete(request({ onToken: (t) => tokens.push(t), onThinking: (t) => thoughts.push(t) }));
    await flush();
    const sent = peer.got[1]!;
    expect(sent.t).toBe("request");
    expect(sent.seq).toBe(2);
    expect(sent.id).toMatch(HEX32);
    peer.send({ t: "thinking", id: sent.id, text: "A lake, " });
    peer.send({ t: "token", id: sent.id, text: "Bring " });
    peer.send({ t: "token", id: sent.id, text: "sandwiches." });
    peer.send({
      t: "result",
      id: sent.id,
      result: { text: "Bring sandwiches.", toolCalls: [{ name: "remind", arguments: { text: "Buy bread", at: "2026-12-12T09:00" } }], stop: "end", stats: { tokensPerSecond: 31.5, generatedTokens: 3 } },
    });
    expect(await done).toEqual({
      text: "Bring sandwiches.",
      toolCalls: [{ name: "remind", arguments: { text: "Buy bread", at: "2026-12-12T09:00" } }],
      stop: "end",
      stats: { tokensPerSecond: 31.5, generatedTokens: 3 },
    });
    expect(tokens).toEqual(["Bring ", "sandwiches."]);
    expect(thoughts).toEqual(["A lake, "]);
  });

  test("the reply budget is capped by the Boost profile and nothing but EngineRequest fields is sent", async () => {
    const { engine, peer } = await connected();
    void engine.complete({ ...request({ maxTokens: 4000, onToken() {} }), botId: "bot-1" } as never);
    await flush();
    const req = peer.got[1]!.request as Record<string, unknown>;
    expect(req.maxTokens).toBe(PROFILE.maxReplyTokens);
    expect(Object.keys(req).sort()).toEqual(["maxTokens", "messages", "sampling", "thinking"]);
    expect(peer.lines[1]).not.toContain("bot-1");
  });

  test("the cache key is a random token per key and per session, never the key itself", async () => {
    const a = await connected();
    const b = await connected();
    const keys: unknown[] = [];
    for (const [s, key] of [[a, "bot-1"], [a, "bot-1"], [a, "bot-2"], [b, "bot-1"]] as const) {
      const p = s.engine.complete(request({ cacheKey: key }));
      await flush();
      const sent = s.peer.got.at(-1)!;
      keys.push((sent.request as { cacheKey: string }).cacheKey);
      s.peer.send({ t: "result", id: sent.id, result: { text: "", toolCalls: [] } });
      await p;
    }
    for (const k of keys) expect(k).toMatch(HEX32);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[0]);
    expect(a.peer.lines.join("")).not.toContain("bot-");
  });

  test("request ids are random and never reused", async () => {
    const { engine, peer } = await connected();
    const ids = new Set<unknown>();
    for (let i = 0; i < 5; i++) {
      const p = engine.complete(request());
      await flush();
      const id = peer.got.at(-1)!.id;
      ids.add(id);
      peer.send({ t: "result", id, result: { text: "ok", toolCalls: [] } });
      await p;
    }
    expect(ids.size).toBe(5);
  });

  test("one request at a time", async () => {
    const { engine, peer } = await connected();
    void engine.complete(request());
    await flush();
    expect((await failure(engine.complete(request()))).code).toBe("busy");
    expect(peer.got.filter((m) => m.t === "request")).toHaveLength(1);
  });

  test("a capability the computer lacks is refused before anything is sent", async () => {
    const { engine, peer } = await connected({}, computerHello({ capabilities: { ...ALL, jsonSchema: false } }));
    expect((await failure(engine.complete(request({ jsonSchema: { type: "object" } })))).code).toBe("capability");
    expect(peer.got).toHaveLength(1);
  });

  test("without a prompt cache on the computer, the cache key stays home", async () => {
    const { engine, peer } = await connected({}, computerHello({ capabilities: { ...ALL, promptCache: false } }));
    void engine.complete(request({ cacheKey: "bot-1" }));
    await flush();
    expect(peer.got[1]!.request).not.toHaveProperty("cacheKey");
  });
});

describe("stop (decision 4, FR-LOOP-06)", () => {
  test("a stop rejects at once, sends cancel, and anything after it is ignored", async () => {
    const { engine, peer } = await connected();
    const stop = new AbortController();
    const tokens: string[] = [];
    const p = engine.complete(request({ signal: stop.signal, onToken: (t) => tokens.push(t) }));
    await flush();
    const id = peer.got[1]!.id;
    peer.send({ t: "token", id, text: "Bring " });
    await flush();
    stop.abort();
    const err = await failure(p);
    expect([err.code, err.outcome]).toEqual(["stopped", "stopped"]);
    await flush();
    expect(peer.got[2]).toEqual({ t: "cancel", seq: 3, id });
    peer.send({ t: "token", id, text: "cake." });
    // The next turn waits until the computer has ended the stopped one, then goes through.
    const next = engine.complete(request());
    await flush();
    expect(peer.got).toHaveLength(3);
    peer.send({ t: "error", id, code: "cancelled" });
    await flush();
    expect(tokens).toEqual(["Bring "]);
    const id2 = peer.got[3]!.id;
    peer.send({ t: "result", id: id2, result: { text: "Hi", toolCalls: [] } });
    expect((await next).text).toBe("Hi");
  });

  test("a stop before the call sends nothing", async () => {
    const { engine, peer } = await connected();
    const stop = new AbortController();
    stop.abort();
    expect((await failure(engine.complete(request({ signal: stop.signal })))).code).toBe("stopped");
    expect(peer.got).toHaveLength(1);
  });
});

describe("failures (decision 5)", () => {
  test("30 s without a token ends the turn as boost_unavailable; each token resets the clock", async () => {
    vi.useFakeTimers();
    const { engine, peer, phone } = await connected();
    const p = failure(engine.complete(request()));
    await vi.advanceTimersByTimeAsync(0);
    const id = peer.got[1]!.id;
    await vi.advanceTimersByTimeAsync(TOKEN_TIMEOUT_MS - 1000);
    peer.send({ t: "token", id, text: "Bring " });
    await vi.advanceTimersByTimeAsync(TOKEN_TIMEOUT_MS - 1000);
    expect(phone.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    const err = await p;
    expect(TOKEN_TIMEOUT_MS).toBe(30_000);
    expect([err.code, err.outcome]).toEqual(["token_timeout", "boost_unavailable"]);
    expect(phone.closed).toBe(true);
  });

  test("the link closing mid-stream is boost_unavailable, and so is every later call", async () => {
    const { engine, peer, computer } = await connected();
    const p = engine.complete(request());
    await flush();
    peer.send({ t: "token", id: peer.got[1]!.id, text: "Bring " });
    computer.close();
    const err = await failure(p);
    expect([err.code, err.outcome]).toEqual(["closed", "boost_unavailable"]);
    expect((await failure(engine.complete(request()))).code).toBe("closed");
  });

  test("an engine failure on the computer is boost_unavailable", async () => {
    const { engine, peer } = await connected();
    const p = engine.complete(request());
    await flush();
    peer.send({ t: "error", id: peer.got[1]!.id, code: "engine_failed" });
    expect((await failure(p)).outcome).toBe("boost_unavailable");
  });

  test.each([
    ["a sequence gap", (id: unknown) => [{ t: "token", seq: 3, id, text: "x" }]],
    ["a duplicate sequence", (id: unknown) => [{ t: "token", seq: 2, id, text: "x" }, { t: "token", seq: 2, id, text: "y" }]],
    ["an unknown request id", () => [{ t: "token", id: "f".repeat(32), text: "x" }]],
    ["a malformed result", (id: unknown) => [{ t: "result", id, result: { text: 1, toolCalls: [] } }]],
    ["a second hello", () => [{ t: "hello", hello: computerHello() }]],
  ])("%s ends the session", async (_name, msgs) => {
    const { engine, peer, phone } = await connected();
    const p = engine.complete(request());
    await flush();
    for (const m of msgs(peer.got[1]!.id)) peer.send(m);
    expect((await failure(p)).code).toBe("protocol");
    expect(phone.closed).toBe(true);
  });

  test("a reply with too many token events ends the session", async () => {
    const { engine, peer, phone } = await connected({ limits: { replyEvents: 3, replyChars: 1000 } });
    const tokens: string[] = [];
    const p = engine.complete(request({ onToken: (t) => tokens.push(t), onThinking: (t) => tokens.push(t) }));
    await flush();
    const id = peer.got[1]!.id;
    peer.send({ t: "thinking", id, text: "a" });
    peer.send({ t: "token", id, text: "b" });
    peer.send({ t: "token", id, text: "c" });
    peer.send({ t: "token", id, text: "d" });
    expect((await failure(p)).code).toBe("too_large");
    expect(tokens).toEqual(["a", "b", "c"]);
    expect(phone.closed).toBe(true);
  });

  test("a reply whose tokens add up past the size cap ends the session", async () => {
    const { engine, peer } = await connected({ limits: { replyEvents: 100, replyChars: 10 } });
    const tokens: string[] = [];
    const p = engine.complete(request({ onToken: (t) => tokens.push(t) }));
    await flush();
    const id = peer.got[1]!.id;
    peer.send({ t: "token", id, text: "12345" });
    peer.send({ t: "token", id, text: "67890" });
    peer.send({ t: "token", id, text: "x" });
    expect((await failure(p)).code).toBe("too_large");
    expect(tokens).toEqual(["12345", "67890"]);
  });

  test("the reply caps have sane defaults", () => {
    expect(MAX_REPLY_EVENTS).toBeGreaterThanOrEqual(4096);
    expect(MAX_REPLY_CHARS).toBeGreaterThanOrEqual(64 * 1024);
  });

  test("a line over 512 KiB ends the session", async () => {
    const { engine, peer } = await connected();
    const p = engine.complete(request());
    await flush();
    peer.raw("a".repeat(512 * 1024 + 1));
    expect((await failure(p)).code).toBe("line_too_long");
  });
});
