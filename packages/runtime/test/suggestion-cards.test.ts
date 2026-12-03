/**
 * Bots wave 2 (#92, spec 6.4 and 6.6, Q206): what a bot can't do alone becomes a card in its chat, never a sheet. A
 * suggestion keeps the exact arguments and their hash; Review runs it in the user's own turn like the night shift's
 * suggestions: an attended session, the bot's grants and mode as they are now, `decide()`, the sheet built from trusted
 * data, the fingerprint a send needs, and the signed log. A payment or a login leaves only a note that opens a new chat.
 */
import { describe, expect, test } from "vitest";
import { nodeSql } from "@hermit/sql-node";
import { createAuditLog, ed25519Signer } from "@hermit/cage";
import { softwareApprovalKey } from "@hermit/cage/testing";
import {
  argsHash, conversationId, createBotCardsStore, serializeWalletRecord, WALLET_NETWORK,
  type ApprovalRequest, type Bot, type WalletRecord,
} from "@hermit/core";
import { profileById, type CompletionEngine } from "@hermit/model";
import { createHermit } from "../src/hermit.ts";
import { reviewCard } from "../src/suggestion-cards.ts";
import type { BotChange } from "../src/bot-api.ts";
import { NOW, PROFILE, setup, type World } from "./bot-harness.ts";

const none = { sites: [], connectors: [] };
const ANA = conversationId("whatsapp", "ana");
const REPLY_ARGS = { conversationId: ANA, text: "Sí voy" };
const REPLY = JSON.stringify({ choice: "reply_message", args: REPLY_ARGS });

function made(change: BotChange): Bot {
  if (change.kind !== "done") throw new Error(`Refused: ${change.reason}`);
  return change.bot;
}

/** A bot in Ask that reads and answers messages, and a routine the user typed that asks it to answer Ana. */
async function replyBot(w: World, name = "Respuestas"): Promise<Bot> {
  return made(await w.hermit.bots.create({ name, role: "Respondes mensajes.", grants: ["messages_read", "messages_reply"], sources: none, mode: null }));
}
const routine = (instruction = "Dile a Ana que sí voy") => ({ kind: "routine" as const, routineId: "rt-1", instruction, trusted: true });

async function rows(w: World) {
  return w.sql.query<{ id: string; bot_id: string; kind: string; fields: string; status: string }>("SELECT id, bot_id, kind, fields, status FROM bot_cards ORDER BY created_at, id");
}

describe("an alone turn's suggestion becomes one card (#92)", () => {
  test("a reply a bot in Ask couldn't send alone is one card with the exact arguments and hash, and nothing is sent", async () => {
    // The model asks three times for the same reply: still one card.
    const w = await setup([REPLY, REPLY, REPLY]);
    const bot = await replyBot(w);
    const out = await w.hermit.runAlone(bot.id, routine());

    expect([w.sent, w.sheets]).toEqual([[], []]);
    expect(out.blocked).toContainEqual(expect.objectContaining({ skill: "reply_message", followUp: "suggestion" }));
    const [row, ...more] = await rows(w);
    expect(more).toEqual([]);
    expect(row).toMatchObject({ bot_id: bot.id, kind: "suggestion", status: "open" });
    expect(JSON.parse(row!.fields)).toEqual({ skill: "reply_message", args: REPLY_ARGS, argsHash: argsHash(REPLY_ARGS) });
    // The chat's view: code's facts only, never the arguments or the bot's words.
    expect(await w.hermit.cards.list(bot.id)).toEqual([{ id: row!.id, botId: bot.id, kind: "suggestion", skill: "reply_message", tainted: false, createdAt: NOW }]);
    expect(JSON.stringify(await w.hermit.cards.list(bot.id))).not.toContain("Sí voy");
  });

  test("Review goes through decide() and the sheet with the bot's grants now; with the grant removed it is refused and nothing runs", async () => {
    const w = await setup([REPLY]);
    const bot = await replyBot(w);
    await w.hermit.runAlone(bot.id, routine());
    const [first] = await w.hermit.cards.list(bot.id);

    expect(await w.hermit.cards.review(first!.id)).toBe("done");
    expect(w.sheets.map((s) => [s.call.skill, s.call.argsHash, s.requireBiometric])).toEqual([["reply_message", argsHash(REPLY_ARGS), true]]);
    expect(w.sheets[0]!.summary.lines.map((l) => l.value)).toEqual(["Ana Prueba (WhatsApp)", "Sí voy"]);
    expect(w.sent).toEqual(["Sí voy"]);
    expect(await w.hermit.cards.list(bot.id)).toEqual([]);
    // The signed log has the proposal, the decision, the approval and the run, each naming the bot.
    const entries = (await w.auditEntries()).filter((e) => e.skill === "reply_message" && e.sessionId.startsWith("card-"));
    expect(entries.map((e) => [e.event, e.bot])).toEqual([["call_proposed", bot.id], ["policy_decided", bot.id], ["approval", bot.id], ["executed", bot.id]]);
    // Acted on: a second tap finds it gone.
    expect(await w.hermit.cards.review(first!.id)).toBe("gone");

    w.say(REPLY);
    await w.hermit.runAlone(bot.id, routine());
    const [second] = await w.hermit.cards.list(bot.id);
    made(await w.hermit.bots.update(bot.id, { grants: ["messages_read"] }));
    expect(await w.hermit.cards.review(second!.id)).toBe("refused");
    expect([w.sheets.length, w.sent]).toEqual([1, ["Sí voy"]]);
    expect(await w.hermit.cards.list(bot.id)).toEqual([]);
  });

  test("a card whose stored arguments changed is refused, with no sheet", async () => {
    const w = await setup([REPLY]);
    const bot = await replyBot(w);
    await w.hermit.runAlone(bot.id, routine());
    const [card] = await w.hermit.cards.list(bot.id);
    const fields = JSON.parse((await rows(w))[0]!.fields) as Record<string, unknown>;
    await w.sql.exec("UPDATE bot_cards SET fields = ? WHERE id = ?", [JSON.stringify({ ...fields, args: { ...REPLY_ARGS, text: "Mejor no voy" } }), card!.id]);
    expect(await w.hermit.cards.review(card!.id)).toBe("refused");
    expect([w.sheets, w.sent]).toEqual([[], []]);
  });

  test("Dismiss closes it without running anything; the report lists every bot's open cards", async () => {
    const w = await setup([REPLY]);
    const a = await replyBot(w, "Respuestas");
    const b = await replyBot(w, "Avisos");
    await w.hermit.runAlone(a.id, routine());
    w.say(REPLY);
    await w.hermit.runAlone(b.id, routine());
    expect((await w.hermit.cards.list()).map((c) => c.botId)).toEqual([a.id, b.id]);
    const [card] = await w.hermit.cards.list(a.id);
    expect(await w.hermit.cards.dismiss(card!.id)).toBe(true);
    expect(await w.hermit.cards.dismiss(card!.id)).toBe(false);
    expect(await w.hermit.cards.review(card!.id)).toBe("gone");
    expect((await w.hermit.cards.list()).map((c) => c.botId)).toEqual([b.id]);
    expect([w.sheets, w.sent]).toEqual([[], []]);
  });

  test("two bots' suggestions at the same time make two cards and never two sheets", async () => {
    // Each run may make up to three model calls; whichever order they run in, each asks for the reply first.
    const w = await setup([REPLY, REPLY, REPLY, REPLY, REPLY, REPLY]);
    const a = await replyBot(w, "Respuestas");
    const b = await replyBot(w, "Avisos");
    await Promise.all([w.hermit.runAlone(a.id, routine()), w.hermit.runAlone(b.id, routine())]);
    expect(w.sheets).toEqual([]);
    const cards = await w.hermit.cards.list();
    expect(cards.map((c) => [c.botId, c.kind]).sort()).toEqual([[a.id, "suggestion"], [b.id, "suggestion"]].sort());
    // Both tapped at once: one sheet at a time, the other waits for its own tap.
    const outcomes = await Promise.all(cards.map((c) => w.hermit.cards.review(c.id)));
    expect(outcomes.sort()).toEqual(["busy", "done"]);
    expect(w.sheets).toHaveLength(1);
  });

  test("a suggestion drafted in a tainted run carries its taint to the sheet", async () => {
    const w = await setup([REPLY]);
    const bot = await replyBot(w);
    await w.hermit.runAlone(bot.id, { kind: "routine", routineId: "rt-2", instruction: "Dile a Ana que sí voy", trusted: false, taintKind: "web" });
    const [card, ...more] = await w.hermit.cards.list(bot.id);
    expect([w.sent, w.sheets, more]).toEqual([[], [], []]);
    expect(card).toMatchObject({ kind: "suggestion", tainted: true });
    expect(await w.hermit.cards.review(card!.id)).toBe("done");
    expect(w.sheets.map((r) => [r.taintKind, r.requireBiometric])).toEqual([["web", true]]);
  });
});

describe("the hard limits hold with the configurable rules removed", () => {
  test("with no rules, a card is refused; a forged card that pays is refused in every mode, before any sheet", async () => {
    const sql = nodeSql();
    const { migrate } = await import("@hermit/core");
    await migrate(sql);
    const cards = createBotCardsStore(sql, () => NOW);
    const audit = createAuditLog(sql, ed25519Signer(new Uint8Array(32).fill(8)));
    const sheets: ApprovalRequest[] = [];
    let ran = 0;
    const PAY = { to: "0x2222222222222222222222222222222222222222", amount: "5" };
    const runtime = (id: string, risk: "send" | "spend") => ({
      def: { id, version: 1, risk, producesUntrusted: false, menuLine: "", args: { type: "object" as const, properties: {}, required: [] }, describeAction: () => ({ title: "x", lines: [] }) },
      execute: async () => (ran++, { ok: true, modelText: "ok" }),
    });
    const deps = (mode: "ask" | "dont_ask", rules: [] | undefined) => ({
      cards, audit,
      cage: async () => ({ botId: "b1", primary: false, mode, grants: ["messages_reply", "wallet_pay"] as const, sources: none }),
      skills: async () => [runtime("reply_message", "send"), runtime("pay", "spend")] as never,
      approvals: { request: async (r: ApprovalRequest) => (sheets.push(r), { kind: "approved" as const, biometric: true, argsHash: r.call.argsHash }) },
      render: async () => ({ conversation: () => undefined }),
      now: () => NOW, newId: () => `id${Math.random()}`,
      ...(rules ? { rules } : {}),
    });
    await cards.add({ id: "c1", botId: "b1", sessionId: "s", kind: "suggestion", fields: { skill: "reply_message", args: REPLY_ARGS, argsHash: argsHash(REPLY_ARGS) }, kinds: [] });
    expect(await reviewCard(deps("dont_ask", []), "c1")).toBe("refused");
    for (const [id, mode] of [["c2", "ask"], ["c3", "dont_ask"]] as const) {
      await cards.add({ id, botId: "b1", sessionId: "s", kind: "suggestion", fields: { skill: "pay", args: PAY, argsHash: argsHash(PAY) }, kinds: [] });
      expect(await reviewCard(deps(mode, undefined), id)).toBe("refused");
    }
    expect([sheets, ran]).toEqual([[], 0]);
  });
});

describe("payments and logins leave only a note (Q206)", () => {
  const wallet = { address: "0x1111111111111111111111111111111111111111" };
  const TO = "0x2222222222222222222222222222222222222222";
  const PAY_PICK = JSON.stringify({ choice: "pay", args: { to: TO, amount: "5" } });

  async function payWorld(script: string[]) {
    const sql = nodeSql();
    const key = softwareApprovalKey(21);
    const steps = [...script];
    const sheets: ApprovalRequest[] = [];
    const engine: CompletionEngine = { complete: async () => ({ text: steps.shift() ?? '{"choice":"respond"}', toolCalls: [] }) };
    const record: WalletRecord = {
      v: 1, id: "w-1", address: wallet.address, path: WALLET_NETWORK.path, chainId: WALLET_NETWORK.chainId, sealed: "ab".repeat(44), words: 12,
      source: "created", createdAt: 1, backedUpAt: 2,
    };
    let n = 0;
    const hermit = createHermit({
      sql, signer: ed25519Signer(new Uint8Array(32).fill(8)),
      notifier: { schedule: async () => "n", cancel: async () => {} },
      calendar: { list: async () => [], add: async () => {}, calendars: async () => [] },
      replySender: { send: async () => "sent" },
      engine,
      // The sheet is reached; the user says no, so nothing is paid here.
      approvals: { request: async (r) => (sheets.push(r), { kind: "denied", reason: "not now" }) },
      now: () => NOW, timeZone: () => "America/Costa_Rica", language: () => "es-419", newId: () => `id-${++n}`,
      bots: { confirm: async () => true },
      approvalKey: {
        port: { state: async () => ({ state: "ready", publicKey: key.spki, level: "strongbox" }), enroll: async (message) => ({ publicKey: key.spki, signature: key.sign(message), level: "strongbox" }), destroy: async () => {} },
        randomBytes: (k) => new Uint8Array(k).fill(++n % 251),
      },
      wallet: {
        key: { exists: async () => true, store: async () => "stored", unwrap: async () => ({ kind: "key", key: new Uint8Array(32).fill(9) }), destroy: async () => {} },
        record: { read: async () => serializeWalletRecord(record), write: async () => {}, remove: async () => {} },
        worklet: {
          create: async () => { throw new Error("unused"); }, restore: async () => { throw new Error("unused"); }, reveal: async () => { throw new Error("unused"); },
          balance: async () => ({ usdt0: 100_000_000n }), close: async () => {},
        },
        random: (k) => new Uint8Array(k).fill(4), onScreen: () => true,
      },
      pay: {
        worklet: {
          open: async () => wallet, balance: async () => ({ usdt0: 100_000_000n, native: 10n ** 18n }), quoteFee: async () => 0n,
          sign: async () => "0x" + "11".repeat(65), submit: async () => "0x" + "22".repeat(32), receipt: async () => "success", close: async () => {},
        },
        confirm: async () => true,
        copy: (_l, k) => k,
      },
    }, profileById(PROFILE.id)!);
    await hermit.init();
    expect(await hermit.approvalKey!.enroll("es-419")).toMatchObject({ ok: true });
    return { sql, hermit, sheets, say: (...more: string[]) => void steps.push(...more) };
  }

  test("a payment an alone turn wanted leaves only the note; asked in the user's own words in a new chat it reaches the signed sheet", async () => {
    const h = await payWorld([PAY_PICK, "Te dejé una nota."]);
    const bot = made(await h.hermit.bots.create({ name: "Pagos", role: "Ayudas con pagos.", grants: ["notes", "wallet_pay"], sources: none, mode: "dont_ask" }, { typed: "entiendo" }));
    await h.hermit.runAlone(bot.id, { kind: "handoff", fromBotId: "hermit", text: `Paga 5 USD₮ a ${TO}.` });

    expect(h.sheets).toEqual([]);
    const [note, ...more] = await h.hermit.cards.list(bot.id);
    expect(more).toEqual([]);
    expect(note).toEqual({ id: note!.id, botId: bot.id, kind: "money_note", createdAt: NOW });
    // Only the bot and that it was a payment: no amount, payee, site or arguments.
    const [row] = await h.sql.query<{ fields: string; kinds: string }>("SELECT fields, kinds FROM bot_cards");
    expect(row!.fields).toBe("{}");
    // A note has no Review: it never runs anything.
    expect(await h.hermit.cards.review(note!.id)).toBe("refused");
    expect(h.sheets).toEqual([]);

    const opened = await h.hermit.cards.openNote(note!.id);
    if (opened.kind !== "opened") throw new Error("The note didn't open a chat.");
    expect(await h.hermit.cards.list(bot.id)).toEqual([]);
    expect((await h.hermit.cards.openNote(note!.id)).kind).toBe("gone");
    const [session] = await h.sql.query<{ bot_id: string; attended: number; tainted: number }>("SELECT bot_id, attended, tainted FROM sessions WHERE id = ?", [opened.sessionId]);
    expect(session).toEqual({ bot_id: bot.id, attended: 1, tainted: 0 });

    h.say(PAY_PICK, "No se pagó.");
    await h.hermit.send(opened.sessionId, `Paga 5 USD₮ a ${TO}`);
    expect(h.sheets.map((s) => [s.call.skill, s.requireBiometric, s.signed !== undefined])).toEqual([["pay", true, true]]);
  });
});
