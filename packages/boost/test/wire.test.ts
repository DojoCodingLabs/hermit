import { describe, expect, test } from "vitest";
import {
  BOOST_PROTOCOL,
  BoostError,
  checkHello,
  createLineSplitter,
  createSequenceCheck,
  decodeMessage,
  encodeMessage,
  MAX_BOOST_LINE_BYTES,
  missingCapability,
  wireRequest,
} from "../src/index.ts";
import { ALL, computerHello, MODEL_B, request } from "./fixtures.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();
const ID = "0123456789abcdef0123456789abcdef";

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(BoostError);
    return (err as BoostError).code;
  }
  throw new Error("did not throw");
}

describe("line splitter (decision 2 and 6)", () => {
  test("splits lines, keeps a partial line and a cut character for the next chunk", () => {
    const split = createLineSplitter();
    const bytes = enc.encode('{"a":"pícnic"}\n{"b"');
    const cut = bytes.indexOf(0xc3) + 1;
    expect(split(bytes.subarray(0, cut))).toEqual([]);
    expect(split(bytes.subarray(cut))).toEqual(['{"a":"pícnic"}']);
    expect(split(enc.encode(":1}\n\n"))).toEqual(['{"b":1}']);
  });

  test("a long line in many small chunks is refused once it passes the limit, before it is joined", () => {
    const split = createLineSplitter(1024);
    for (let i = 0; i < 16; i++) expect(split(new Uint8Array(64).fill(0x61))).toEqual([]);
    expect(code(() => split(new Uint8Array(1).fill(0x61)))).toBe("line_too_long");
  });

  test("lines that span chunks and several lines in one chunk come out whole and in order", () => {
    const split = createLineSplitter();
    expect(split(enc.encode("ab"))).toEqual([]);
    expect(split(enc.encode("c"))).toEqual([]);
    expect(split(enc.encode("d\nef\ng"))).toEqual(["abcd", "ef"]);
    expect(split(enc.encode("h\n"))).toEqual(["gh"]);
  });

  test("a line fed one byte at a time costs linear work, not a rescan per chunk (security review)", { timeout: 3000 }, () => {
    const split = createLineSplitter();
    const one = new Uint8Array([0x61]);
    for (let i = 0; i < 256 * 1024; i++) split(one);
    expect(split(enc.encode("\n"))).toEqual(["a".repeat(256 * 1024)]);
  });

  test("a line exactly at the limit passes", () => {
    const split = createLineSplitter(8);
    expect(split(enc.encode("aaaa"))).toEqual([]);
    expect(split(enc.encode("aaaa\n"))).toEqual(["aaaaaaaa"]);
  });

  test("a line over 512 KiB is refused", () => {
    expect(MAX_BOOST_LINE_BYTES).toBe(512 * 1024);
    const split = createLineSplitter();
    expect(code(() => split(new Uint8Array(MAX_BOOST_LINE_BYTES + 1).fill(0x61)))).toBe("line_too_long");
  });
});

describe("codec", () => {
  test("a hello round-trips and is one line", () => {
    const bytes = encodeMessage({ t: "hello", seq: 1, hello: computerHello() });
    const text = dec.decode(bytes);
    expect(text.endsWith("\n")).toBe(true);
    expect(text.slice(0, -1)).not.toContain("\n");
    expect(decodeMessage(text.slice(0, -1), "computer")).toEqual({ t: "hello", seq: 1, hello: computerHello() });
  });

  test("a request round-trips with only EngineRequest fields", () => {
    const msg = { t: "request" as const, seq: 2, id: ID, request: wireRequest(request({ jsonSchema: { type: "object" } })) };
    expect(decodeMessage(dec.decode(encodeMessage(msg)).trim(), "phone")).toEqual(msg);
  });

  test("a message over the line limit is not sent", () => {
    const big = request({ messages: [{ role: "user", content: "a".repeat(MAX_BOOST_LINE_BYTES) }] });
    expect(code(() => encodeMessage({ t: "request", seq: 1, id: ID, request: wireRequest(big) }))).toBe("too_large");
  });

  test.each([
    ["not JSON", "{", "phone"],
    ["not an object", "[1]", "phone"],
    ["an unknown type", '{"t":"shell","seq":1}', "phone"],
    ["a token from the phone", `{"t":"token","seq":1,"id":"${ID}","text":"x"}`, "phone"],
    ["a cancel from the computer", `{"t":"cancel","seq":1,"id":"${ID}"}`, "computer"],
    ["a seq that isn't a positive integer", `{"t":"cancel","seq":1.5,"id":"${ID}"}`, "phone"],
    ["a short request id", '{"t":"cancel","seq":1,"id":"abc"}', "phone"],
    ["an extra field", `{"t":"cancel","seq":1,"id":"${ID}","botId":"b1"}`, "phone"],
    ["an unknown error code", `{"t":"error","seq":1,"code":"oops"}`, "computer"],
    ["a bad stop", `{"t":"result","seq":1,"id":"${ID}","result":{"text":"","toolCalls":[],"stop":"crash"}}`, "computer"],
    ["unknown stats", `{"t":"result","seq":1,"id":"${ID}","result":{"text":"","toolCalls":[],"stats":{"user":"x"}}}`, "computer"],
    ["negative stats", `{"t":"result","seq":1,"id":"${ID}","result":{"text":"","toolCalls":[],"stats":{"promptTokens":-1}}}`, "computer"],
    ["tool call arguments that are not an object", `{"t":"result","seq":1,"id":"${ID}","result":{"text":"","toolCalls":[{"name":"remind","arguments":"rm -rf"}]}}`, "computer"],
    ["tool call arguments that are an array", `{"t":"result","seq":1,"id":"${ID}","result":{"text":"","toolCalls":[{"name":"remind","arguments":[1]}]}}`, "computer"],
    ["a tool call without arguments", `{"t":"result","seq":1,"id":"${ID}","result":{"text":"","toolCalls":[{"name":"remind"}]}}`, "computer"],
    ["tool call arguments over 64 KiB", `{"t":"result","seq":1,"id":"${ID}","result":{"text":"","toolCalls":[{"name":"remind","arguments":{"text":"${"a".repeat(64 * 1024)}"}}]}}`, "computer"],
    ["an extra result field", `{"t":"result","seq":1,"id":"${ID}","result":{"text":"","toolCalls":[],"log":[]}}`, "computer"],
    ["a hello without flags", '{"t":"hello","seq":1,"hello":{"protocol":{"major":1,"minor":0},"modelSha256":"x","profileId":"p","contextTokens":1}}', "computer"],
  ] as const)("refuses %s", (_name, line, from) => {
    expect(code(() => decodeMessage(line, from))).toBe("protocol");
  });

  test.each([
    ["a bot id as cache key", { cacheKey: "bot-1:session-7" }],
    ["an unknown role", { messages: [{ role: "admin", content: "x" }] }],
    ["an extra request field", { contactName: "Ana Pérez" }],
    ["a zero token budget", { maxTokens: 0 }],
    ["an unknown tool choice", { toolChoice: "any" }],
  ])("refuses a request with %s", (_name, over) => {
    const req = { ...wireRequest(request()), ...over };
    expect(code(() => decodeMessage(JSON.stringify({ t: "request", seq: 1, id: ID, request: req }), "phone"))).toBe("protocol");
  });
});

describe("only EngineRequest fields cross (decision 7)", () => {
  test("callbacks, the signal and anything else are dropped; the cache key is the given token", () => {
    const extra = { ...request({ cacheKey: "bot-1", prefill: true, longForm: false, onToken() {}, onThinking() {}, signal: new AbortController().signal }), botId: "bot-1", sessionId: "s-9" };
    const wire = wireRequest(extra, "ab".repeat(16));
    expect(Object.keys(wire).sort()).toEqual(["cacheKey", "longForm", "maxTokens", "messages", "prefill", "sampling", "thinking"]);
    expect(wire.cacheKey).toBe("ab".repeat(16));
    expect(wireRequest(request({ cacheKey: "bot-1" })).cacheKey).toBeUndefined();
  });

  test("messages and tools keep only their own fields", () => {
    const req = request({ tools: [{ name: "remind", description: "Set a reminder", parameters: { type: "object" }, handler: () => 1 } as never] });
    req.messages[0] = { ...req.messages[0]!, name: "Ana" } as never;
    const wire = wireRequest(req);
    expect(wire.tools).toEqual([{ name: "remind", description: "Set a reminder", parameters: { type: "object" } }]);
    expect(wire.messages[0]).toEqual({ role: "system", content: "You are a helpful assistant." });
  });
});

describe("order and replay (decision 10)", () => {
  test("a sequence starts at 1 and only goes up by one", () => {
    const check = createSequenceCheck();
    check(1);
    check(2);
    expect(code(() => check(2))).toBe("protocol");
    const gap = createSequenceCheck();
    gap(1);
    expect(code(() => gap(3))).toBe("protocol");
    expect(code(() => createSequenceCheck()(2))).toBe("protocol");
  });
});

describe("hello (decision 3)", () => {
  const own = computerHello();
  test("a minor version difference is fine", () => {
    expect(checkHello(own, computerHello({ protocol: { major: 1, minor: 7 } }))).toBeNull();
  });
  test("refuses another major version, model or profile", () => {
    expect(BOOST_PROTOCOL.major).toBe(1);
    expect(checkHello(own, computerHello({ protocol: { major: 2, minor: 0 } }))).toBe("version_mismatch");
    expect(checkHello(own, computerHello({ modelSha256: MODEL_B }))).toBe("model_mismatch");
    expect(checkHello(own, computerHello({ profileId: "other" }))).toBe("profile_mismatch");
  });
});

describe("capabilities", () => {
  test("names the first flag a request needs and the computer lacks", () => {
    const none = { thinking: false, jsonSchema: false, nativeTools: false, promptCache: false };
    expect(missingCapability(wireRequest(request()), none)).toBeNull();
    expect(missingCapability(wireRequest(request({ thinking: { enabled: true } })), none)).toBe("thinking");
    expect(missingCapability(wireRequest(request({ jsonSchema: {} })), none)).toBe("jsonSchema");
    expect(missingCapability(wireRequest(request({ tools: [{ name: "a", description: "b", parameters: {} }] })), none)).toBe("nativeTools");
    expect(missingCapability(wireRequest(request({ prefill: true }), "ab".repeat(16)), none)).toBe("promptCache");
    expect(missingCapability(wireRequest(request({ thinking: { enabled: true }, jsonSchema: {} })), ALL)).toBeNull();
  });
});
