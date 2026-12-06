// #218: the bots' news lines, in code's words from packages/copy; the types that carry them. Tests only, bot-news.ts is unchanged.
import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { createTranslator, placeholders } from "../../copy/src/index.ts";
import { botNewsLines, isBotNews, type BotNews, type BotNewsLine } from "../src/bot-news.ts";
import { at } from "./helpers.ts";

const load = (name: string): Record<string, string> => JSON.parse(readFileSync(new URL(`../../copy/locales/${name}.json`, import.meta.url), "utf8"));
const locales = { en: load("en"), "es-419": load("es-419") };
const en = createTranslator(locales.en);
const es = createTranslator(locales["es-419"]);

const news = (over: Partial<BotNews> = {}): BotNews => ({ botId: "b1", name: "Viajes", at: at(1), results: 0, pending: 0, money: false, login: false, failed: [], ...over });

/** The placeholders a line's copy needs: its own vars, plus `time` for a line that has an `at`. */
const needed = (line: BotNewsLine): string[] => [...new Set([...Object.keys(line.vars), ...(line.at !== undefined ? ["time"] : [])])].sort();

describe("the bots' news lines (#218)", () => {
  test("no results, nothing pending, no notes, no failures and no check-in gives an empty list", () => {
    expect(botNewsLines(news())).toEqual([]);
  });

  test("one result is the one-result line and three are the count line, the same for pending", () => {
    expect(botNewsLines(news({ results: 1 }))).toEqual([{ key: "HM-CHAT-01.report.results.one", vars: {} }]);
    expect(botNewsLines(news({ results: 3 }))).toEqual([{ key: "HM-CHAT-01.report.results", vars: { count: "3" } }]);
    expect(botNewsLines(news({ pending: 1 }))).toEqual([{ key: "HM-CHAT-01.report.pending.one", vars: {} }]);
    expect(botNewsLines(news({ pending: 3 }))).toEqual([{ key: "HM-CHAT-01.report.pending", vars: { count: "3" } }]);
  });

  test("a money note and a login note each add their own line, worded with the bot's name", () => {
    expect(botNewsLines(news({ money: true }))).toEqual([{ key: "HM-BOT-02.moneyNote.pay", vars: { name: "Viajes" } }]);
    expect(botNewsLines(news({ login: true }))).toEqual([{ key: "HM-BOT-02.moneyNote.login", vars: { name: "Viajes" } }]);
  });

  test("the newest failure is the one named, and no line when nothing failed", () => {
    expect(botNewsLines(news({ failed: [at(2), at(1)] }))).toEqual([{ key: "HM-CHAT-01.report.failed", vars: { name: "Viajes" }, at: at(2) }]);
    expect(botNewsLines(news({ failed: [] }))).toEqual([]);
  });

  test("an idle or a paused check-in adds its own line", () => {
    expect(botNewsLines(news({ checkIn: "idle" }))).toEqual([{ key: "HM-CHAT-01.checkin.idle", vars: { name: "Viajes" } }]);
    expect(botNewsLines(news({ checkIn: "paused" }))).toEqual([{ key: "HM-CHAT-01.checkin.paused", vars: { name: "Viajes" } }]);
  });

  test("with everything set the lines come in that order", () => {
    expect(botNewsLines(news({ results: 2, pending: 1, money: true, login: true, failed: [at(2)], checkIn: "idle" }))).toEqual([
      { key: "HM-CHAT-01.report.results", vars: { count: "2" } },
      { key: "HM-CHAT-01.report.pending.one", vars: {} },
      { key: "HM-BOT-02.moneyNote.pay", vars: { name: "Viajes" } },
      { key: "HM-BOT-02.moneyNote.login", vars: { name: "Viajes" } },
      { key: "HM-CHAT-01.report.failed", vars: { name: "Viajes" }, at: at(2) },
      { key: "HM-CHAT-01.checkin.idle", vars: { name: "Viajes" } },
    ]);
  });

  test("the bot's own words are never a line, only its latest result is a quote", () => {
    const lines = botNewsLines(news({ results: 1, quote: "Bajó el vuelo." }));
    expect(JSON.stringify(lines)).not.toContain("Bajó el vuelo.");
  });

  test("every key the lines can return exists in both locales and its placeholders match the values given", () => {
    const keys = new Set<string>();
    const check = (n: BotNews): void => {
      for (const line of botNewsLines(n)) {
        keys.add(line.key);
        const wanted = needed(line);
        for (const locale of ["en", "es-419"] as const) {
          const text = locales[locale][line.key] ?? "";
          expect(text).toBeTruthy();
          expect(placeholders(text), line.key).toEqual(wanted);
        }
        const vars = { ...line.vars, ...(line.at !== undefined ? { time: "6:00 p.m." } : {}) };
        expect(en(line.key, vars), line.key).not.toContain("{");
        expect(es(line.key, vars), line.key).not.toContain("{");
      }
    };
    check(news());
    check(news({ results: 1 }));
    check(news({ results: 3 }));
    check(news({ pending: 1 }));
    check(news({ pending: 3 }));
    check(news({ money: true }));
    check(news({ login: true }));
    check(news({ failed: [at(2)] }));
    check(news({ checkIn: "idle" }));
    check(news({ checkIn: "paused" }));
    check(news({ results: 2, pending: 1, money: true, login: true, failed: [at(2), at(1)], checkIn: "idle" }));
    expect([...keys].sort()).toEqual([
      "HM-BOT-02.moneyNote.login",
      "HM-BOT-02.moneyNote.pay",
      "HM-CHAT-01.checkin.idle",
      "HM-CHAT-01.checkin.paused",
      "HM-CHAT-01.report.failed",
      "HM-CHAT-01.report.pending",
      "HM-CHAT-01.report.pending.one",
      "HM-CHAT-01.report.results",
      "HM-CHAT-01.report.results.one",
    ]);
  });

  test("a full bot news is accepted and a partial or wrong kind is refused", () => {
    const full: BotNews = { botId: "b1", name: "Viajes", at: at(1), results: 1, pending: 2, money: true, login: false, failed: [] };
    expect(isBotNews(full)).toBe(true);
    expect(isBotNews(news())).toBe(true);
    expect(isBotNews(null)).toBe(false);
    expect(isBotNews("Viajes")).toBe(false);
    expect(isBotNews(undefined)).toBe(false);
    expect(isBotNews({})).toBe(false);
    expect(isBotNews({ botId: "b1", name: "Viajes" })).toBe(false);
    expect(isBotNews({ botId: "b1", at: at(1), results: 1, pending: 0, money: false, login: false, failed: [] })).toBe(false);
    expect(isBotNews({ ...full, failed: "nope" })).toBe(false);
  });
});
