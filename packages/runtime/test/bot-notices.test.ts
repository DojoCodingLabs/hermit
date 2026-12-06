import { readFileSync } from "node:fs";
import type { Bot, BotCard, BotCardKind, BotCardsStore, NewBotCard, NotifierPort } from "@hermit/core";
import { describe, expect, test } from "vitest";
import { NOTICE_KEYS, noticeFor, withNotices, type BotNotice } from "../src/bot-notices.ts";

const NOW = 1700000000000;
const BOT = { id: "b1", name: "Noticias" };

describe("noticeFor", () => {
  // Every BotCardKind in packages/core/src/bot-cards-store.ts: the kinds that wait for the user and a result
  // tell the user; the folds and check_in stay in the chat.
  test("each card kind gives the notice it should, or none", () => {
    const expected: Array<[BotCardKind, BotNotice | undefined]> = [
      ["suggestion", "needs_ok"],
      ["result", "result"],
      ["money_note", "needs_ok"],
      ["login_note", "needs_ok"],
      ["handoff_fold", undefined],
      ["routine_fold", undefined],
      ["check_in", undefined],
    ];
    for (const [kind, want] of expected) expect(noticeFor(kind), kind).toBe(want);
  });

  test("every NOTICE_KEYS value exists in both locales", () => {
    for (const locale of ["en", "es-419"] as const) {
      const copy = JSON.parse(readFileSync(new URL(`../../copy/locales/${locale}.json`, import.meta.url), "utf8")) as Record<string, string>;
      for (const key of Object.values(NOTICE_KEYS)) expect(copy[key], `${locale} has ${key}`).toBeTypeOf("string");
    }
  });
});

function fakeCards(): BotCardsStore {
  const cards = new Map<string, BotCard>();
  return {
    async add(card) {
      const made: BotCard = { ...card, kinds: [...card.kinds], status: "open", createdAt: NOW, updatedAt: NOW };
      cards.set(card.id, made);
      return made;
    },
    async get(id) {
      return cards.get(id);
    },
    async open(botId) {
      return [...cards.values()].filter((c) => c.status === "open" && (botId === undefined || c.botId === botId));
    },
    async close(id, status) {
      const card = cards.get(id);
      if (!card || card.status !== "open") return false;
      cards.set(id, { ...card, status });
      return true;
    },
    async update(id, fields) {
      const card = cards.get(id);
      if (!card || card.status !== "open") return false;
      cards.set(id, { ...card, fields });
      return true;
    },
  };
}

interface Scheduled {
  id: string;
  at: number;
  title: string;
}

function harness(opts: { notify?: boolean; found?: boolean; botThrows?: boolean; scheduleThrows?: boolean } = {}) {
  const scheduled: Scheduled[] = [];
  const sayCalls: Array<[string, Record<string, string>]> = [];
  const notifier: NotifierPort = {
    async schedule(input) {
      if (opts.scheduleThrows) throw new Error("notifier down");
      scheduled.push(input);
      return input.id;
    },
    async cancel() {},
  };
  const bot = { ...BOT, notify: opts.notify ?? true } as unknown as Bot;
  const wrapped = withNotices(fakeCards(), {
    async bot(id) {
      if (opts.botThrows) throw new Error("bot lookup down");
      return opts.found === false || id !== BOT.id ? undefined : bot;
    },
    notifier,
    say(key, vars) {
      sayCalls.push([key, vars]);
      return `${key} (${vars.name})`;
    },
    now: () => NOW,
  });
  return { wrapped, scheduled, sayCalls };
}

const card = (kind: BotCardKind, fields: Record<string, unknown> = {}): NewBotCard => ({
  id: "c1",
  botId: BOT.id,
  sessionId: "s1",
  kind,
  fields,
  kinds: [],
});

describe("withNotices", () => {
  test("a result card schedules one result notice, titled by say from the bot's name only", async () => {
    const { wrapped, scheduled, sayCalls } = harness();
    const made = await wrapped.add(card("result", { text: "mensaje secreto de la tarjeta" }));
    expect(made.id).toBe("c1");
    expect(scheduled).toEqual([{ id: `bot-${BOT.id}-result`, at: NOW, title: `${NOTICE_KEYS.result} (${BOT.name})` }]);
    expect(sayCalls).toEqual([[NOTICE_KEYS.result, { name: BOT.name }]]);
    expect(scheduled[0]!.title).not.toContain("mensaje secreto");
  });

  test("a suggestion card schedules a needs-ok notice", async () => {
    const { wrapped, scheduled, sayCalls } = harness();
    await wrapped.add(card("suggestion"));
    expect(scheduled).toEqual([{ id: `bot-${BOT.id}-needs-ok`, at: NOW, title: `${NOTICE_KEYS.needs_ok} (${BOT.name})` }]);
    expect(sayCalls).toEqual([[NOTICE_KEYS.needs_ok, { name: BOT.name }]]);
  });

  test("a fold card schedules nothing", async () => {
    const { wrapped, scheduled, sayCalls } = harness();
    await wrapped.add(card("handoff_fold"));
    expect(scheduled).toEqual([]);
    expect(sayCalls).toEqual([]);
  });

  test("a bot with notifications off, or one that cannot be found, schedules nothing", async () => {
    const off = harness({ notify: false });
    await off.wrapped.add(card("result"));
    expect(off.scheduled).toEqual([]);

    const missing = harness({ found: false });
    await missing.wrapped.add(card("result"));
    expect(missing.scheduled).toEqual([]);
  });

  test("a failing notifier or bot lookup never fails the card", async () => {
    const scheduleBoom = harness({ scheduleThrows: true });
    await expect(scheduleBoom.wrapped.add(card("result"))).resolves.toMatchObject({ id: "c1" });
    expect(scheduleBoom.scheduled).toEqual([]);

    const botBoom = harness({ botThrows: true });
    await expect(botBoom.wrapped.add(card("suggestion"))).resolves.toMatchObject({ id: "c1" });
    expect(botBoom.scheduled).toEqual([]);
  });

  test("the other store methods still reach the store under the wrapper", async () => {
    const { wrapped } = harness();
    await wrapped.add(card("result"));
    expect(await wrapped.get("c1")).toMatchObject({ id: "c1", status: "open" });
    expect(await wrapped.open()).toHaveLength(1);
    expect(await wrapped.open(BOT.id)).toHaveLength(1);
    expect(await wrapped.open("other-bot")).toEqual([]);
    expect(await wrapped.update("c1", { state: "done" })).toBe(true);
    expect((await wrapped.get("c1"))!.fields).toEqual({ state: "done" });
    expect(await wrapped.close("c1", "done")).toBe(true);
    expect(await wrapped.get("c1")).toMatchObject({ status: "done" });
    expect(await wrapped.open()).toEqual([]);
    expect(await wrapped.close("c1", "done")).toBe(false);
  });
});
