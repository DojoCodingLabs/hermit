import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { RoutineRun } from "@hermit/core";
import type { RoutineView } from "../../../packages/runtime/src/bot-api.ts";
import { ROUTINE_REFUSALS, ROUTINE_RUN_REASONS } from "../../../packages/runtime/src/bot-api.ts";
import { createTranslator } from "../../../packages/copy/src/index.ts";
import { previewLine, routineLine, routineRefusalKey, runLine } from "./routine-view.ts";

const locale = (name: string) => JSON.parse(readFileSync(new URL(`../../../packages/copy/locales/${name}.json`, import.meta.url), "utf8")) as Record<string, string>;
const es = createTranslator(locale("es-419"));
const en = createTranslator(locale("en"));
const ZONE = "America/Costa_Rica";
/** 9:02 in Costa Rica (UTC-6). */
const AT_902 = Date.UTC(2026, 10, 11, 15, 2);
const AT_1000 = Date.UTC(2026, 10, 11, 16, 0);

const run = (over: Partial<RoutineRun> = {}): RoutineRun => ({
  id: "x1", routineId: "r1", botId: "b1", state: "done", changed: false, modelMs: 900, test: false, startedAt: AT_902, endedAt: AT_902 + 30_000, ...over,
});
const routine = (over: Partial<RoutineView> = {}): RoutineView => ({
  id: "r1", botId: "b1", words: "revisa los precios cada hora", instruction: "revisa los precios cada hora", trust: "typed",
  rule: { kind: "every_minutes", minutes: 60 }, active: true, nextRunAt: AT_1000, createdAt: 0, ...over,
});

test("HM-BOT-04: the line said back is the decision's, with around for the next run", () => {
  const r = routine({ lastRun: run() });
  assert.equal(routineLine(r, es, "es-419", ZONE), "Cada hora · próxima hacia las 10:00 · última 9:02, sin novedades");
  assert.equal(routineLine(r, en, "en", ZONE), "Every hour · next around 10:00 AM · last 9:02 AM, nothing new");
});

test("HM-BOT-04: a failed last run says why in code's words", () => {
  const r = routine({ lastRun: run({ state: "failed", reason: "budget" }) });
  assert.equal(routineLine(r, es, "es-419", ZONE), "Cada hora · próxima hacia las 10:00 · última 9:02, falló: se le acabó el tiempo");
  assert.equal(routineLine(r, en, "en", ZONE), "Every hour · next around 10:00 AM · last 9:02 AM, failed: it ran out of time");
  // A code no copy words reads as the general failure, never as the code itself.
  assert.match(routineLine(routine({ lastRun: run({ state: "failed", reason: "weird" }) }), en, "en", ZONE), /failed: something went wrong$/);
});

test("HM-BOT-04: a routine that is off or paused has no next run", () => {
  assert.equal(routineLine(routine({ active: false, nextRunAt: undefined }), es, "es-419", ZONE), "Cada hora");
  const line = routineLine(routine({ active: false, pausedReason: "idle", nextRunAt: undefined }), en, "en", ZONE);
  assert.equal(line, "Every hour");
});

test("HM-BOT-04: the words read back before saving say around for the next run", () => {
  assert.equal(previewLine({ kind: "ok", rule: { kind: "daily", hour: 8, minute: 0 }, nextAt: Date.UTC(2026, 10, 12, 14, 0) }, es, "es-419", ZONE), "Todos los días a las 8:00 · próxima hacia las 8:00");
  assert.equal(previewLine({ kind: "refused", reason: "cant_parse" }, en, "en", ZONE), "I didn't get when. Try “every hour” or “every day at 8”.");
});

test("HM-BOT-04: each run says how it went, a failure with why, a test marked", () => {
  assert.deepEqual(runLine(run({ state: "running", endedAt: undefined }), es), { state: "En curso", test: false });
  assert.deepEqual(runLine(run({ test: true }), en), { state: "Done", test: true });
  assert.deepEqual(runLine(run({ state: "failed", reason: "needs_user" }), es), { state: "Falló: necesitaba preguntarte algo", test: false });
});

test("HM-BOT-04: every run reason and refusal has copy in both locales", () => {
  for (const dict of [locale("es-419"), locale("en")]) {
    for (const reason of ROUTINE_RUN_REASONS) assert.ok(dict[`HM-BOT-04.routineReason.${reason}`], reason);
    for (const reason of ROUTINE_REFUSALS) assert.ok(dict[routineRefusalKey(reason)], reason);
  }
});
