import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { CompletionEngine, EngineRequest } from "@hermit/model";
import { boostEngine, BoostError, boostNotice, serveBoost } from "../src/index.ts";
import { ALL, MODEL_B, PROFILE, request } from "./fixtures.ts";
import { flush, memoryPair } from "./pipe.ts";

const SERVED = { modelSha256: PROFILE.modelSha256, profileId: PROFILE.id, contextTokens: PROFILE.contextTokens, capabilities: ALL };

/** A fake model on the computer: streams words, offers one tool call, and stops between words when cancelled. */
function fakeModel(words: string[], gate?: Promise<void>) {
  const seen: EngineRequest[] = [];
  const engine: CompletionEngine = {
    async complete(req) {
      seen.push(req);
      for (const [i, w] of words.entries()) {
        if (req.signal?.aborted) throw new Error("cancelled");
        req.onToken?.(w);
        if (i === 0 && gate) await gate;
      }
      if (req.signal?.aborted) throw new Error("cancelled");
      return { text: words.join(""), toolCalls: [{ name: "remind", arguments: { text: "Buy bread", at: "2026-12-12T09:00" } }], stop: "length", stats: { generatedTokens: words.length } };
    },
  };
  return { engine, seen };
}

describe("phone and computer over an in-memory pipe", () => {
  test("a turn: the phone's engine streams the computer's tokens and gets the tool call back unexecuted", async () => {
    const { phone, computer } = memoryPair();
    const model = fakeModel(["Bring ", "sandwiches."]);
    serveBoost(computer, model.engine, { hello: SERVED, maxReplyTokens: PROFILE.maxReplyTokens });
    const engine = boostEngine(phone, { profile: PROFILE, capabilities: ALL });
    const tokens: string[] = [];
    const res = await engine.complete(request({ cacheKey: "bot-1", onToken: (t) => tokens.push(t) }));
    expect(tokens).toEqual(["Bring ", "sandwiches."]);
    expect(res).toEqual({ text: "Bring sandwiches.", toolCalls: [{ name: "remind", arguments: { text: "Buy bread", at: "2026-12-12T09:00" } }], stop: "length", stats: { generatedTokens: 2 } });
    expect(model.seen[0]!.messages).toEqual(request().messages);
    expect(model.seen[0]!.cacheKey).toMatch(/^[0-9a-f]{32}$/);
  });

  test("a stop on the phone cancels on the computer, and the next turn works", async () => {
    const { phone, computer } = memoryPair();
    let open!: () => void;
    const model = fakeModel(["Bring ", "cake."], new Promise((r) => (open = r)));
    serveBoost(computer, model.engine, { hello: SERVED, maxReplyTokens: PROFILE.maxReplyTokens });
    const engine = boostEngine(phone, { profile: PROFILE, capabilities: ALL });
    const stop = new AbortController();
    const tokens: string[] = [];
    const turn = engine.complete(request({ signal: stop.signal, onToken: (t) => tokens.push(t) })).catch((e: unknown) => e);
    for (let i = 0; i < 20 && tokens.length === 0; i++) await flush();
    stop.abort();
    expect(((await turn) as BoostError).code).toBe("stopped");
    await flush();
    expect(model.seen[0]!.signal?.aborted).toBe(true);
    open();
    await flush();
    expect(tokens).toEqual(["Bring "]);
    expect((await engine.complete(request())).text).toBe("Bring cake.");
  });

  test("another model on the computer: both sides refuse, the phone asks to update Boost", async () => {
    const { phone, computer } = memoryPair();
    const model = fakeModel(["x"]);
    serveBoost(computer, model.engine, { hello: { ...SERVED, modelSha256: MODEL_B }, maxReplyTokens: PROFILE.maxReplyTokens });
    const engine = boostEngine(phone, { profile: PROFILE, capabilities: ALL });
    const err = (await engine.complete(request()).catch((e: unknown) => e)) as BoostError;
    expect(err.code).toBe("model_mismatch");
    expect(boostNotice(err)).toEqual({ text: "common.boost.updateNeeded", action: "common.boost.update" });
    expect(model.seen).toHaveLength(0);
  });

  test("the computer going away mid-turn is boost_unavailable with Run on the phone", async () => {
    const { phone, computer } = memoryPair();
    const model = fakeModel(["Bring ", "cake."], new Promise(() => {}));
    serveBoost(computer, model.engine, { hello: SERVED, maxReplyTokens: PROFILE.maxReplyTokens });
    const engine = boostEngine(phone, { profile: PROFILE, capabilities: ALL });
    const tokens: string[] = [];
    const turn = engine.complete(request({ onToken: (t) => tokens.push(t) })).catch((e: unknown) => e);
    for (let i = 0; i < 20 && tokens.length === 0; i++) await flush();
    computer.close();
    const err = (await turn) as BoostError;
    expect([err.code, err.outcome]).toEqual(["closed", "boost_unavailable"]);
    expect(boostNotice(err)).toEqual({ text: "common.outcome.boost_unavailable", action: "common.boost.runOnPhone" });
  });
});

describe("copy (CT-04, CT-10)", () => {
  test("every Boost notice has words in both locales", () => {
    for (const locale of ["en", "es-419"]) {
      const words = JSON.parse(readFileSync(new URL(`../../copy/locales/${locale}.json`, import.meta.url), "utf8")) as Record<string, string>;
      for (const code of ["closed", "model_mismatch"] as const) {
        const n = boostNotice(new BoostError(code));
        expect(words[n.text], `${locale} ${n.text}`).toBeTruthy();
        expect(words[n.action], `${locale} ${n.action}`).toBeTruthy();
      }
    }
  });
});
