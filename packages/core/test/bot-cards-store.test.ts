import { beforeEach, describe, expect, test } from "vitest";
import { nodeSql } from "@hermit/sql-node";
import { MIGRATIONS, migrate } from "../src/schema.ts";
import { createBotsStore, type BotsStore } from "../src/bots-store.ts";
import { createBotCardsStore, type BotCardsStore } from "../src/bot-cards-store.ts";
import { argsHash } from "../src/canonical.ts";
import type { SqlPort } from "../src/ports.ts";

const NOW = Date.UTC(2026, 10, 11, 21, 0);
const ARGS = { conversationId: "whatsapp:ana", text: "Sí voy" };

let sql: SqlPort;
let clock: number;
let bots: BotsStore;
let cards: BotCardsStore;

beforeEach(async () => {
  sql = nodeSql();
  await migrate(sql);
  clock = NOW;
  bots = createBotsStore(sql, () => clock);
  cards = createBotCardsStore(sql, () => clock);
  const none = { sites: [], connectors: [] };
  await bots.create({ id: "b1", name: "Respuestas", role: "Respondes mensajes.", grants: ["messages_reply"], sources: none, mode: null });
  await bots.create({ id: "b2", name: "Pagos", role: "Ayudas con pagos.", grants: ["wallet_pay"], sources: none, mode: null });
});

describe("migration 20 (bot_cards, #79 point 3)", () => {
  test("a database at migration 19 applies only 20, and the table checks its kind, status and kinds", async () => {
    const db = nodeSql();
    await migrate(db, MIGRATIONS.filter((m) => m.id <= 19));
    expect(await migrate(db, MIGRATIONS.filter((m) => m.id <= 20))).toEqual([20]);
    const cols = (await db.query<{ name: string }>("PRAGMA table_info(bot_cards)")).map((c) => c.name);
    expect(cols).toEqual(["id", "bot_id", "session_id", "kind", "fields", "status", "kinds", "created_at", "updated_at"]);
    const insert = (kind: string, status: string, kinds: string) =>
      db.exec("INSERT INTO bot_cards (id, bot_id, session_id, kind, fields, status, kinds, created_at, updated_at) VALUES (?, 'b', 's', ?, '{}', ?, ?, 1, 1)", [`${kind}${status}${kinds}`, kind, status, kinds]);
    await expect(insert("words", "open", "")).rejects.toThrow();
    await expect(insert("suggestion", "lost", "")).rejects.toThrow();
    await expect(insert("suggestion", "open", "mail")).rejects.toThrow();
    await insert("suggestion", "open", "private,web");
  });
});

describe("bot cards store (#92)", () => {
  test("a suggestion keeps the skill, its exact arguments and hash, the bot, the taint kind, what the run read and the time", async () => {
    const card = await cards.add({
      id: "c1", botId: "b1", sessionId: "s1", kind: "suggestion",
      fields: { skill: "reply_message", args: ARGS, argsHash: argsHash(ARGS), taintKind: "bot" }, kinds: ["web", "private"],
    });
    expect(card).toEqual({
      id: "c1", botId: "b1", sessionId: "s1", kind: "suggestion", status: "open",
      fields: { skill: "reply_message", args: ARGS, argsHash: argsHash(ARGS), taintKind: "bot" },
      kinds: ["private", "web"], createdAt: NOW, updatedAt: NOW,
    });
    expect(await cards.get("c1")).toEqual(card);
  });

  test("open cards are listed oldest first, by bot or for every bot, and stay until acted on or dismissed", async () => {
    await cards.add({ id: "c1", botId: "b1", sessionId: "s1", kind: "suggestion", fields: { skill: "reply_message", args: ARGS, argsHash: argsHash(ARGS) }, kinds: [] });
    clock += 1000;
    await cards.add({ id: "c2", botId: "b2", sessionId: "s2", kind: "money_note", fields: {}, kinds: [] });
    clock += 1000;
    await cards.add({ id: "c3", botId: "b1", sessionId: "s3", kind: "login_note", fields: {}, kinds: [] });
    expect((await cards.open("b1")).map((c) => c.id)).toEqual(["c1", "c3"]);
    expect((await cards.open()).map((c) => c.id)).toEqual(["c1", "c2", "c3"]);

    clock += 1000;
    expect(await cards.close("c1", "dismissed")).toBe(true);
    // Only an open card closes: a second tap finds it gone.
    expect(await cards.close("c1", "done")).toBe(false);
    expect(await cards.get("c1")).toMatchObject({ status: "dismissed", updatedAt: NOW + 3000 });
    expect((await cards.open()).map((c) => c.id)).toEqual(["c2", "c3"]);
  });

  test("deleting a bot deletes its cards and the cards in its chats", async () => {
    await sql.exec("INSERT INTO sessions (id, attended, tainted, started_at, bot_id) VALUES ('s9', 0, 0, 1, 'b1')");
    await cards.add({ id: "c1", botId: "b1", sessionId: "s1", kind: "suggestion", fields: { skill: "reply_message", args: ARGS, argsHash: argsHash(ARGS) }, kinds: [] });
    await cards.add({ id: "c2", botId: "b2", sessionId: "s9", kind: "money_note", fields: {}, kinds: [] });
    await cards.add({ id: "c3", botId: "b2", sessionId: "s2", kind: "money_note", fields: {}, kinds: [] });
    await bots.remove("b1");
    expect((await sql.query<{ id: string }>("SELECT id FROM bot_cards ORDER BY id")).map((r) => r.id)).toEqual(["c3"]);
  });
  test("#93: an open card's fields change in place, code's values only; a closed card's don't", async () => {
    await cards.add({ id: "f1", botId: "b1", sessionId: "s1", kind: "handoff_fold", fields: { contextId: "x1", count: 1, state: "working" }, kinds: [] });
    clock += 1000;
    expect(await cards.update("f1", { contextId: "x1", count: 3, state: "done" })).toBe(true);
    expect(await cards.get("f1")).toMatchObject({ fields: { contextId: "x1", count: 3, state: "done" }, status: "open", createdAt: NOW, updatedAt: NOW + 1000 });
    await cards.close("f1", "expired");
    expect(await cards.update("f1", { contextId: "x1", count: 4 })).toBe(false);
    expect(await cards.update("nope", {})).toBe(false);
    expect((await cards.get("f1"))!.fields).toEqual({ contextId: "x1", count: 3, state: "done" });
  });
});
