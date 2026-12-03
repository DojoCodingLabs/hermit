import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { BotUsageRow } from "../../../packages/runtime/src/bot-usage.ts";
import { createTranslator } from "../../../packages/copy/src/index.ts";
import { minutesWord, usageLines } from "./bot-usage-view.ts";

const locale = (name: string) => JSON.parse(readFileSync(new URL(`../../../packages/copy/locales/${name}.json`, import.meta.url), "utf8")) as Record<string, string>;
const es = createTranslator(locale("es-419"));
const en = createTranslator(locale("en"));
const MIN = 60_000;

const row = (over: Partial<BotUsageRow> = {}): BotUsageRow => ({
  botId: "b1", name: "Viajes", primary: false,
  today: { chatMs: 4 * MIN, backgroundMs: 8 * MIN, batteryMs: 6 * MIN },
  week: { chatMs: 30 * MIN, backgroundMs: 61 * MIN, batteryMs: 40 * MIN },
  ...over,
});

test("minutes: whole minutes, under one minute is never shown as none", () => {
  assert.equal(minutesWord(0), "0");
  assert.equal(minutesWord(10_000), "<1");
  assert.equal(minutesWord(89_000), "1");
  assert.equal(minutesWord(91_000), "2");
});

test("HM-SET-01: today's model time, chat apart from background, and the week, in both languages", () => {
  assert.deepEqual(usageLines(row(), es, undefined), [
    "12 min de modelo hoy",
    "4 min en el chat, 8 min en segundo plano",
    "91 min en los últimos 7 días: 30 en el chat, 61 en segundo plano",
  ]);
  assert.deepEqual(usageLines(row(), en, undefined), [
    "12 min of model time today",
    "4 min in chat, 8 min in the background",
    "91 min in the last 7 days: 30 in chat, 61 in the background",
  ]);
});

test("with no measurement there is no battery line: no number the phone can't back", () => {
  const lines = usageLines(row(), en, undefined);
  assert.ok(lines.every((l) => !l.includes("%")));
});

test("once a phone measured it, today's battery is an estimate from background model time on battery", () => {
  const measured = { phone: "Phone Model X", percentPerHour: 10 };
  // 6 minutes on battery at 10% an hour: 1%.
  assert.equal(usageLines(row(), es, measured).at(-1), "Cerca de 1% de batería");
  assert.equal(usageLines(row(), en, measured).at(-1), "About 1% of battery");
  // Under half a percent reads as under one, never as none.
  assert.equal(usageLines(row({ today: { chatMs: 0, backgroundMs: MIN, batteryMs: MIN } }), en, measured).at(-1), "About <1% of battery");
  // Nothing on battery today: no battery line at all.
  assert.equal(usageLines(row({ today: { chatMs: MIN, backgroundMs: 0, batteryMs: 0 } }), en, measured).length, 3);
});

test("the copy keys exist in both locales with the same placeholders, and no em or en dashes", () => {
  for (const key of ["botUsage", "botUsageSub", "botUsageTime", "botUsageSplit", "botUsageWeek", "botUsageBattery", "botUsageHow", "botUsageBatteryNone", "botUsageBatteryFrom", "botUsageFailed"]) {
    const [a, b] = [locale("en")[`HM-SET-01.${key}`], locale("es-419")[`HM-SET-01.${key}`]];
    assert.ok(a && b, key);
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(vars(a), vars(b), key);
    assert.ok(!/[–—]/.test(a + b), key);
  }
});
