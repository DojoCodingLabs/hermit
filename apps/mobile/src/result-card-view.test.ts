import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { BotCardView, PostedResultView } from "../../../packages/runtime/src/bot-api.ts";
import { createTranslator } from "../../../packages/copy/src/index.ts";
import { answerLines, postedLines, readNoteKey, resultCardLines } from "./result-card-view.ts";

// #94 (decided in #82): a result card says code's facts only. Synthetic names only.
const locale = (name: string) => JSON.parse(readFileSync(new URL(`../../../packages/copy/locales/${name}.json`, import.meta.url), "utf8")) as Record<string, string>;
const es = createTranslator(locale("es-419"));
const en = createTranslator(locale("en"));
const AT = new Date(2026, 10, 11, 18, 0).getTime();
const NOW = AT + 3 * 60 * 60_000;
/** Intl puts a no-break space before "p.m." and "PM"; the expectations read it as a space. */
const plain = <V extends object>(v: V): V => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x).replace(/ /g, " ")])) as V;
type ResultView = Extract<BotCardView, { kind: "result" }>;
const card = (over: Partial<ResultView> = {}): ResultView => ({
  id: "c1", botId: "hermit", kind: "result", fromBotId: "b1", name: "Viajes", status: "done", count: 1, at: AT, readable: true, createdAt: AT, ...over,
});

test("HM-BOT-02: a result card's title, time and status are code's, in both languages", () => {
  assert.deepEqual(plain(resultCardLines(card(), es, NOW, "es-419")), {
    title: "Resultado de Viajes", at: "Viajes, 6:00 p.m.", status: "1 resultado", open: "Abrir el chat de Viajes", dismiss: "Descartar", read: "Leerlo",
  });
  assert.deepEqual(plain(resultCardLines(card({ count: 3, readable: false }), en, NOW, "en")), {
    title: "Result from Viajes", at: "Viajes, 6:00 PM", status: "3 results", open: "Open Viajes's chat", dismiss: "Dismiss",
  });
  assert.equal(resultCardLines(card({ status: "failed", count: 0, readable: false }), es, NOW, "es-419").status, "No terminó");
});

test("HM-BOT-02: an older result names its day", () => {
  assert.equal(plain(resultCardLines(card(), es, AT + 26 * 60 * 60_000, "es-419")).at, "Viajes, Ayer, 6:00 p.m.");
});

test("HM-BOT-02: in its own chat, a bot's words are quoted and marked as its own, for whom and when", () => {
  const posted: PostedResultView = { id: "t1", by: "Viajes", forName: "Hermit", at: AT, text: "Hay tren cada hora." };
  assert.deepEqual(plain(postedLines(posted, es, NOW, "es-419")), {
    to: "Para Hermit, 6:00 p.m.", text: "“Hay tren cada hora.”", marked: "Lo escribió Viajes con lo que leyó. Hermit no actúa sobre esto.",
  });
  assert.equal(postedLines(posted, en, NOW, "en").marked, "Viajes wrote this from what it read. Hermit doesn't act on it.");
});

test("HM-BOT-02: the answer drawn from a result is quoted and marked as drawn from that bot's result, never as Hermit's own reply", () => {
  assert.deepEqual(answerLines({ answer: "Hay tren cada hora.", from: "Viajes" }, es), {
    text: "“Hay tren cada hora.”", marked: "Respuesta de Hermit con el resultado de Viajes. No actúa sobre esto.",
  });
  assert.equal(answerLines({ answer: "x", from: "Viajes" }, en).marked, "Hermit's answer from Viajes's result. It doesn't act on it.");
});

test("HM-BOT-02: a refused read says it couldn't read it, never a model error", () => {
  assert.equal(es(readNoteKey("not_found")), "No pude leer ese resultado.");
  assert.equal(readNoteKey("not_readable"), "HM-BOT-02.result.readFailed");
  assert.equal(readNoteKey("no_answer"), "HM-BOT-02.result.readFailed");
});
