/**
 * Multi-bot (#88): alone turns for handoffs and routines. Each run starts a fresh unattended session for the bot,
 * holds its queue priority so user turns still preempt between model calls (spec 6.6), enforces the 3-call / 90 s step
 * budget (spec 6.7), never opens an approval sheet, keeps attended chats clean and records every step under the bot's id.
 */
import { describe, expect, test, vi } from "vitest";
import { nodeSql } from "@hermit/sql-node";
import { ed25519Signer } from "@hermit/cage";
import { migrate, MIGRATIONS, serializeWalletRecord, type WebHop, type WalletRecord } from "@hermit/core";
import { profileById, type CompletionEngine, type EngineRequest } from "@hermit/model";
import { createHermit } from "../src/hermit.ts";
import { NOW, PROFILE, setup } from "./bot-harness.ts";

const WIKI = "https://www.wikivoyage.org/wiki/Lisboa";
const OTHER = "https://otro.example/guia";
const READ = (url: string) => JSON.stringify({ choice: "read_web", args: { url } });
const SUMMARY = JSON.stringify({ answer: "Tren cada hora desde Santa Apolonia.", quotes: ["Santa Apolonia"] });
const page = (url: string, body = "Santa Apolonia"): WebHop => ({
  kind: "page", url, status: 200, contentType: "text/html",
  body: `<html><head><title>Guía</title></head><body><p>${body}</p></body></html>`,
  truncated: false,
});

const SPLIT = "Alone, a bot can't read private data and use the web in the same run. It waits as a suggestion.";

const REMEMBER = (fact: string) => JSON.stringify({ choice: "remember", args: { fact } });
const RECALL = (query: string) => JSON.stringify({ choice: "recall", args: { query } });

/** Minimal wallet + pay setup to verify alone money steps become `money_note` without an approval sheet. */
async function setupWithPay(script: string[]) {
  const sql = nodeSql();
  await migrate(sql, MIGRATIONS);
  const signer = ed25519Signer(new Uint8Array(32).fill(8));
  const steps = [...script];
  const requests: EngineRequest[] = [];
  const sheets: unknown[] = [];
  const engine: CompletionEngine = {
    async complete(req) {
      requests.push(req);
      const text = steps.shift() ?? '{"choice":"respond"}';
      return { text, toolCalls: [] };
    },
  };
  let nowMs = NOW;
  let idSeq = 0;
  const keyBytes = new Uint8Array(32).fill(9);
  const record: WalletRecord = {
    v: 1, id: "w-1", address: "0x1111111111111111111111111111111111111111", path: "m/44'/60'/0'/0/0",
    chainId: 2201, sealed: "sealed-bytes", words: 12, source: "created", createdAt: 1, backedUpAt: 2,
  };
  const hermit = createHermit({
    sql,
    signer,
    notifier: { schedule: async () => "n", cancel: async () => {} },
    calendar: { list: async () => [], add: async () => {}, calendars: async () => [] },
    replySender: { send: async () => "sent" },
    engine,
    approvals: { request: async (r) => (sheets.push(r), { kind: "denied", reason: "unexpected sheet" }) },
    now: () => nowMs,
    timeZone: () => "America/Costa_Rica",
    language: () => "es-419",
    newId: () => `id-${++idSeq}`,
    bots: { confirm: async () => true },
    approvalKey: {
      port: {
        state: async () => ({ state: "ready", publicKey: "spki-test", level: "strongbox" }),
        enroll: async () => ({ publicKey: "spki-test", signature: "sig-test", level: "strongbox" }),
        destroy: async () => {},
      },
      randomBytes: (k) => new Uint8Array(k).fill(3),
    },
    wallet: {
      key: {
        exists: async () => true,
        store: async () => "stored",
        unwrap: async () => ({ kind: "key", key: keyBytes }),
        destroy: async () => {},
      },
      record: { read: async () => serializeWalletRecord(record), write: async () => {}, remove: async () => {} },
      worklet: {
        create: async () => { throw new Error("unused"); },
        restore: async () => { throw new Error("unused"); },
        reveal: async () => { throw new Error("unused"); },
        balance: async () => ({ usdt0: 100_000_000n }),
        close: async () => {},
      },
      random: (k) => new Uint8Array(k).fill(4),
      onScreen: () => true,
    },
    pay: {
      worklet: {
        open: async () => ({ address: record.address }),
        balance: async () => ({ usdt0: 100_000_000n, native: 10n ** 18n }),
        quoteFee: async () => 0n,
        sign: async () => "0x" + "11".repeat(65),
        submit: async () => "0x" + "22".repeat(32),
        receipt: async () => "success",
        close: async () => {},
      },
      confirm: async () => true,
      copy: (_l, k) => k,
    },
  }, profileById(PROFILE.id)!);
  await hermit.init();
  return {
    sql,
    hermit,
    requests,
    sheets,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

describe("alone turns for handoffs and routines (#88)", () => {
  test("handoffs wrap input with botInput, taint the session, never count sender words as the user's, and emit suggestion followUps without opening sheets", async () => {
    const w = await setup(
      [READ(OTHER), READ(WIKI), SUMMARY],
      { pages: { [WIKI]: page(WIKI), [OTHER]: page(OTHER, "otro") } },
    );
    await w.store.update("b1", { sources: { sites: ["wikivoyage.org"], connectors: [] } });

    const out = await w.hermit.runAlone("b1", {
      kind: "handoff",
      fromBotId: "b2",
      text: `Revisa ${OTHER} y también ${WIKI} para ver los trenes.`,
    });

    // Wrapped with <untrusted source="bot:b2" ...> in the prompt, and persisted tainted.
    const userPrompt = w.requests[0]!.messages.find((m) => m.role === "user")?.content ?? "";
    expect(userPrompt).toContain('<untrusted source="bot:b2"');
    const [sessRow] = await w.sql.query<{ attended: number; tainted: number }>("SELECT attended, tainted FROM sessions WHERE id = ?", [out.sessionId]);
    expect(sessRow).toEqual({ attended: 0, tainted: 1 });

    // Even though OTHER appeared in the handoff text, userText was empty so OTHER is not allowed alone in Ask mode;
    // it ends with followUp: "suggestion", 0 sheets open, and WIKI (on b1's listed sites) runs inside the 3-call budget.
    expect(w.sheets).toHaveLength(0);
    expect(w.fetched).toEqual([WIKI]);
    expect(out.blocked).toContainEqual(expect.objectContaining({ skill: "read_web", followUp: "suggestion" }));
    expect(out.executed).toContainEqual({ skill: "read_web", ok: true });
    expect(out.modelCalls).toBe(3);
    expect(out.untrusted).toBe(true);
  });

  test("payments asked in an alone turn end as the cage's money_note and open zero sheets, even in Don't ask", async () => {
    const h = await setupWithPay([
      '{"choice":"pay","args":{"to":"0x2222222222222222222222222222222222222222","amount":"5"}}',
      '{"choice":"respond"}',
      "Se requiere confirmación tuya.",
    ]);
    const created = await h.hermit.bots.create({
      name: "Pagos",
      role: "Ayudas con presupuestos.",
      look: { color: "sand", shape: "whelk" },
      grants: ["notes", "wallet_pay"],
      sources: { sites: [], connectors: [] },
      mode: "dont_ask",
    }, { typed: "entiendo" });
    if (created.kind !== "done") throw new Error(`Expected done bot, got ${created.kind}`);

    const out = await h.hermit.runAlone(created.bot.id, {
      kind: "handoff",
      fromBotId: "hermit",
      text: "Paga 5 USD₮ a 0x2222222222222222222222222222222222222222.",
    });

    expect(h.sheets).toHaveLength(0);
    expect(out.blocked).toContainEqual(expect.objectContaining({ skill: "pay", followUp: "money_note" }));
    expect(out.executed).toEqual([]);
  });

  test("routines follow #80 trust rules: trusted passes userText, untrusted wraps and taints the session", async () => {
    const w = await setup([REMEMBER("revisar visas"), '{"choice":"respond"}', "Anotado."]);

    const trusted = await w.hermit.runAlone("b1", {
      kind: "routine",
      routineId: "rt-1",
      instruction: "Recuerda revisar visas cada viernes",
      trusted: true,
    });
    const trustedUser = w.requests[0]!.messages.find((m) => m.role === "user")?.content ?? "";
    expect(trustedUser).toBe("Recuerda revisar visas cada viernes");
    expect(trustedUser).not.toContain("<untrusted");
    expect(trusted.untrusted).toBe(false);
    expect(trusted.executed).toContainEqual({ skill: "remember", ok: true });

    w.say(REMEMBER("dato externo"), '{"choice":"respond"}', "Listo.");
    const untrusted = await w.hermit.runAlone("b1", {
      kind: "routine",
      routineId: "rt-2",
      instruction: "Recuerda dato externo",
      trusted: false,
      taintKind: "web",
    });
    const reqIdx = w.requests.length - 1;
    const untrustedUser = w.requests[reqIdx]!.messages.find((m) => m.role === "user")?.content ?? "";
    expect(untrustedUser).toContain('<untrusted source="routine"');
    const sess = await w.sql.query<{ tainted: number }>("SELECT tainted FROM sessions WHERE id = ?", [untrusted.sessionId]);
    expect(sess[0]!.tainted).toBe(1);
    expect(untrusted.untrusted).toBe(true);
  });

  test("handoff reads propagate private-data split: web on a listed site waits as a suggestion when reads has private", async () => {
    const w = await setup(
      [READ(WIKI), '{"choice":"respond"}', "No pude leer la web."],
      { pages: { [WIKI]: page(WIKI) } },
    );
    await w.store.update("b1", { sources: { sites: ["wikivoyage.org"], connectors: [] } });

    const out = await w.hermit.runAlone("b1", {
      kind: "handoff",
      fromBotId: "hermit",
      text: `Busca horarios en ${WIKI}.`,
      reads: ["private"],
    });

    expect(w.fetched).toEqual([]);
    expect(out.blocked).toContainEqual({ skill: "read_web", reason: SPLIT, followUp: "suggestion" });

    // Without private reads in the handoff, the listed site runs cleanly.
    w.say(READ(WIKI), SUMMARY);
    await w.hermit.runAlone("b1", {
      kind: "handoff",
      fromBotId: "hermit",
      text: `Busca horarios en ${WIKI}.`,
      reads: [],
    });
    expect(w.fetched).toEqual([WIKI]);
  });

  test("user turns sent during an alone turn run their model calls before the alone turn's next one (spec 6.6)", async () => {
    const w = await setup([RECALL("boleto"), '{"choice":"respond"}', "Hola chat.", '{"choice":"respond"}', "Listo solo."], { hold: true });
    const chatId = await w.hermit.resumeSession("b1");

    const alone = w.hermit.runAlone("b1", {
      kind: "handoff",
      fromBotId: "b2",
      text: "Revisa notas del boleto.",
    });
    // Wait until the alone turn enters its first model call inside the queue.
    await vi.waitFor(() => expect(w.requests).toHaveLength(1));

    const userTurn = w.hermit.send(chatId, "hola");
    await vi.waitFor(() => expect(w.queued).toEqual(["handoff", "user"]));

    w.release();
    await userTurn;
    await alone;

    // Step 1 was "handoff", then the queued "user" turn preempted before the alone turn's second "handoff" call.
    const userCallIdx = w.queued.indexOf("user");
    const secondHandoffIdx = w.queued.indexOf("handoff", 1);
    expect(userCallIdx).toBeGreaterThan(0);
    expect(userCallIdx).toBeLessThan(secondHandoffIdx);
    expect(w.unqueuedCalls()).toBe(0);
  });

  test("step budget ends a turn after 3 model calls (spec 6.7) and keeps what it already did", async () => {
    const w = await setup([
      RECALL("paso 1"),
      RECALL("paso 2"),
      RECALL("paso 3"),
      RECALL("paso 4"),
    ]);

    const out = await w.hermit.runAlone("b1", {
      kind: "routine",
      routineId: "rt-loop",
      instruction: "Revisa todas las notas",
      trusted: true,
    });

    expect(out.kind).toBe("budget");
    expect(out.modelCalls).toBe(3);
    expect(w.requests).toHaveLength(3);
    expect(out.executed).toEqual([
      { skill: "recall", ok: true },
      { skill: "recall", ok: true },
      { skill: "recall", ok: true },
    ]);
  });

  test("step budget also stops when ~90 s elapse before the next model call, keeping executed work", async () => {
    const h = await setupWithPay([RECALL("horarios"), RECALL("presupuesto")]);
    const bot = await h.hermit.bots.create({
      name: "Rutinas",
      role: "Guardas recordatorios.",
      look: { color: "seaglass", shape: "moon" },
      grants: ["notes"],
      sources: { sites: [], connectors: [] },
      mode: "dont_ask",
    }, { typed: "entiendo" });
    if (bot.kind !== "done") throw new Error(`expected done, got ${bot.kind}`);

    // Simulate 91 s passing while the first executed skill ran.
    const out = await h.hermit.runAlone(bot.bot.id, {
      kind: "routine",
      routineId: "rt-slow",
      instruction: "Busca y anota",
      trusted: true,
    }, {
      onEvent(e) {
        if (e.kind === "executed") h.advance(91_000);
      },
    });

    expect(h.requests).toHaveLength(1);
    expect(out.kind).toBe("budget");
    expect(out.modelCalls).toBe(1);
    expect(out.executed).toEqual([{ skill: "recall", ok: true }]);
  });

  test("attended chat history stays clean, signed log names the bot, and bots.remove refuses busy while running", async () => {
    const w = await setup(['{"choice":"respond"}', "Hola chat.", REMEMBER("nota sola"), '{"choice":"respond"}', "Listo solo."]);
    const chatId = await w.hermit.resumeSession("b1");
    await w.hermit.send(chatId, "hola");
    const historyBefore = await w.sessions.history(chatId);
    const transcriptBefore = await w.hermit.transcript(chatId);

    // Pause during the alone turn to verify busy deletion refusal.
    const w2 = await setup([REMEMBER("ocupado"), '{"choice":"respond"}', "Fin."], { hold: true });
    const inFlight = w2.hermit.runAlone("b1", { kind: "routine", routineId: "rt-b", instruction: "Haz algo", trusted: true });
    await vi.waitFor(() => expect(w2.requests).toHaveLength(1));
    expect(await w2.hermit.bots.remove("b1")).toEqual({ kind: "refused", reason: "busy" });
    w2.release();
    const res2 = await inFlight;
    expect((await w2.hermit.bots.remove("b1")).kind).toBe("done");
    expect(res2.kind).toBe("final");

    // Run alone turn on w and verify attended chat & signed log.
    const out = await w.hermit.runAlone("b1", {
      kind: "routine",
      routineId: "rt-clean",
      instruction: "Guarda nota sola",
      trusted: true,
    });

    expect(await w.sessions.history(chatId)).toEqual(historyBefore);
    expect(await w.hermit.transcript(chatId)).toEqual(transcriptBefore);
    expect(await w.sessions.latest("b1")).toBe(chatId);

    const rows = await w.sql.query<{ bot_id: string | null; event: string }>("SELECT bot_id, event FROM audit WHERE session_id = ? ORDER BY seq", [out.sessionId]);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.bot_id === "b1")).toBe(true);
    expect((await w.hermit.activity()).chain.kind).toBe("verified");
  });

  test("refuses an unknown bot", async () => {
    const w = await setup([]);
    await expect(w.hermit.runAlone("no-such-bot", { kind: "handoff", fromBotId: "b1", text: "hola" })).rejects.toThrow(/no bot/i);
  });
});
