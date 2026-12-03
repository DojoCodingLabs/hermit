import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTranslator } from "../../../packages/copy/src/index.ts";
import { cardLine, reviewNoteKey } from "./bot-card-view.ts";

const locale = (name: string) => JSON.parse(readFileSync(new URL(`../../../packages/copy/locales/${name}.json`, import.meta.url), "utf8")) as Record<string, string>;
const es = createTranslator(locale("es-419"));
const en = createTranslator(locale("en"));

test("a suggestion card is code's words: the bot's name, the skill's name and why it waits", () => {
  const line = cardLine({ id: "c1", botId: "b1", kind: "suggestion", skill: "reply_message", tainted: false, createdAt: 1 }, "Viajes");
  assert.equal(line.kind, "suggestion");
  if (line.kind !== "suggestion") return;
  assert.equal(es(line.titleKey, line.vars), "Viajes sugiere esto");
  assert.equal(en(line.titleKey, line.vars), "Viajes suggests this");
  assert.equal(es(line.skillKey), "Responder un mensaje");
  assert.equal(es(line.whyKey), "Lo preparó trabajando sin ti, así que espera tu OK.");
  assert.deepEqual([es(line.reviewKey), es(line.dismissKey), en(line.reviewKey), en(line.dismissKey)], ["Revisar", "Descartar", "Review", "Dismiss"]);
});

test("a money or login note says only which it is, with the bot's name", () => {
  const pay = cardLine({ id: "c2", botId: "b1", kind: "money_note", createdAt: 1 }, "Viajes");
  const login = cardLine({ id: "c3", botId: "b1", kind: "login_note", createdAt: 1 }, "Viajes");
  assert.ok(pay.kind === "note" && login.kind === "note");
  if (pay.kind !== "note" || login.kind !== "note") return;
  assert.equal(es(pay.textKey, pay.vars), "Viajes quiere pagar: ábrelo para hacerlo.");
  assert.equal(en(login.textKey, login.vars), "Viajes wants to log in: open it to do it.");
});

test("after Review: a refusal says it can't be done anymore; done and declined say nothing", () => {
  assert.equal(es(reviewNoteKey("refused")!), "Esta sugerencia ya no se puede hacer. No se hizo nada.");
  assert.equal(reviewNoteKey("gone"), "HM-BOT-02.suggestion.gone");
  assert.ok(reviewNoteKey("failed"));
  assert.equal(reviewNoteKey("done"), undefined);
  assert.equal(reviewNoteKey("declined"), undefined);
  assert.equal(reviewNoteKey("busy"), undefined);
});
