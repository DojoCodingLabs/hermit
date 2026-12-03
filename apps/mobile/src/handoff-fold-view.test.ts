import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { HandoffFoldView, HandoffThreadView } from "../../../packages/runtime/src/bot-api.ts";
import { createTranslator } from "../../../packages/copy/src/index.ts";
import { foldLine, threadLines } from "./handoff-fold-view.ts";

// #93: a chain of handoffs, folded into one line of code's words; tapping it opens the chain. Synthetic names only.
const locale = (name: string) => JSON.parse(readFileSync(new URL(`../../../packages/copy/locales/${name}.json`, import.meta.url), "utf8")) as Record<string, string>;
const es = createTranslator(locale("es-419"));
const en = createTranslator(locale("en"));
const AT = new Date(2026, 10, 11, 18, 0).getTime();
const NOW = AT + 3 * 60 * 60_000;
/** Intl puts a no-break space before "p.m." and "PM"; the expectations read it as a space. */
const plain = <V extends object>(v: V): V => JSON.parse(JSON.stringify(v).replace(/ | /g, " ")) as V;
const fold = (over: Partial<HandoffFoldView> = {}): HandoffFoldView => ({
  id: "f1", botId: "hermit", contextId: "x1", otherBotId: "b1", name: "Viajes", count: 3, state: "done", at: AT, ...over,
});

test("HM-BOT-02: a chain of 3 messages folds into one line, \"3 messages with Viajes\", with its state and time", () => {
  assert.deepEqual(plain(foldLine(fold(), en, NOW, "en")), {
    title: "3 messages with Viajes", status: "Done", at: "6:00 PM", a11y: "3 messages with Viajes. Done. 6:00 PM",
  });
  assert.deepEqual(plain(foldLine(fold(), es, NOW, "es-419")), {
    title: "3 mensajes con Viajes", status: "Listo", at: "6:00 p.m.", a11y: "3 mensajes con Viajes. Listo. 6:00 p.m.",
  });
});

test("HM-BOT-02: one message is said in the singular, with the house's .one key", () => {
  assert.equal(foldLine(fold({ count: 1 }), es, NOW, "es-419").title, "1 mensaje con Viajes");
  assert.equal(foldLine(fold({ count: 1 }), en, NOW, "en").title, "1 message with Viajes");
});

test("HM-BOT-02: every state is code's words, in both languages", () => {
  const status = (state: HandoffFoldView["state"], t: typeof es) => foldLine(fold({ state }), t, NOW, "en").status;
  assert.deepEqual(["working", "done", "failed", "waiting"].map((s) => status(s as HandoffFoldView["state"], es)), [
    "Viajes está trabajando en esto", "Listo", "No se pudo terminar", "Espera a mañana",
  ]);
  assert.deepEqual(["working", "done", "failed", "waiting"].map((s) => status(s as HandoffFoldView["state"], en)), [
    "Viajes is working on this", "Done", "Couldn't finish", "Waiting for tomorrow",
  ]);
});

test("HM-BOT-02: TalkBack reads the line as one item that says its state", () => {
  const line = foldLine(fold({ state: "working", count: 2 }), en, NOW, "en");
  assert.match(line.a11y, /^2 messages with Viajes\. Viajes is working on this\. /);
});

test("HM-BOT-02: an older line names its day", () => {
  assert.equal(plain(foldLine(fold(), es, AT + 26 * 60 * 60_000, "es-419")).at, "Ayer, 6:00 p.m.");
});

test("HM-BOT-02: the opened thread marks each message with its bot, and quotes and marks the other bots' words", () => {
  const thread: HandoffThreadView = {
    id: "f1", botId: "b1", name: "Hermit", state: "done",
    messages: [
      { id: "m1", botId: "hermit", by: "Hermit", own: false, text: "Busca trenes de Lisboa a Oporto", at: AT },
      { id: "m2", botId: "b1", by: "Viajes", own: true, text: "Busca una receta para el tren", at: AT },
      { id: "m3", botId: "b2", by: "Recetas", own: false, text: "Arroz con leche en frascos.", at: AT },
    ],
  };
  const lines = plain(threadLines(thread, es, NOW, "es-419"));
  assert.equal(lines.title, "Mensajes con Hermit");
  assert.deepEqual(lines.messages.map((m) => [m.by, m.text, m.marked]), [
    ["Hermit", "“Busca trenes de Lisboa a Oporto”", "Lo escribió Hermit. Hermit no lo tomó como una orden tuya."],
    ["Viajes", "“Busca una receta para el tren”", undefined],
    ["Recetas", "“Arroz con leche en frascos.”", "Lo escribió Recetas. Hermit no lo tomó como una orden tuya."],
  ]);
  assert.equal(lines.messages[0]!.at, "6:00 p.m.");
  assert.equal(threadLines(thread, en, NOW, "en").messages[2]!.marked, "Recetas wrote this. Hermit didn't take it as an order from you.");
  assert.equal(threadLines(thread, en, NOW, "en").title, "Messages with Hermit");
});
