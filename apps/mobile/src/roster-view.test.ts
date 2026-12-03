import assert from "node:assert/strict";
import { test } from "node:test";
import type { RosterRow } from "@hermit/runtime";
import { headerParts, hermitChatHref, hermitChatSteps, modeChip, rowLine, rowSpoken, rowTime, unreadBadge } from "./roster-view.ts";

const row = (over: Partial<RosterRow>): RosterRow => ({
  bot: { id: "b1", name: "Precios", role: "", primary: false, pinOrder: null, hidden: false, notify: true, mode: null, grants: [], sources: { sites: [], connectors: [] }, createdAt: 1 },
  mode: "ask",
  lastAt: 1,
  unread: 0,
  ...over,
});

test("HM-BOT-01: a row says who wrote last, and the mode chip shows only for Auto and Don't ask", () => {
  assert.deepEqual(rowLine(row({ preview: { who: "user", text: "hola" } })), { key: "HM-BOT-01.you", vars: { text: "hola" } });
  assert.deepEqual(rowLine(row({ preview: { who: "bot", text: "Encontré el bautismo." } })), { text: "Encontré el bautismo." });
  assert.deepEqual(rowLine(row({})), { key: "HM-BOT-01.empty" });
  assert.equal(modeChip("ask"), undefined);
  assert.deepEqual(modeChip("auto"), { key: "HM-BOT-04.chip.auto", tone: "amber" });
  assert.deepEqual(modeChip("dont_ask"), { key: "HM-BOT-04.chip.dontAsk", tone: "coral" });
});

test("HM-BOT-01: Hermit's row is read with its line, time and mode, plus coordinator", () => {
  const words = { primary: "coordinador", pinned: "Fijado" };
  assert.equal(rowSpoken({ name: "Hermit", primary: true, preview: "2 bots trabajando", time: "Hace 2 min", pinned: false, chip: "Auto" }, words), "Hermit, coordinador, 2 bots trabajando, Hace 2 min, Auto");
  assert.equal(rowSpoken({ name: "Recetas", primary: false, preview: "Sin mensajes", time: "Ayer", pinned: true }, words), "Recetas, Sin mensajes, Ayer, Fijado");
});

test("HM-BOT-02: the first-run bar hides the identity but keeps the mode chip", () => {
  assert.deepEqual(headerParts({ quiet: true, mode: "dont_ask" }), { identity: false, chip: { key: "HM-BOT-04.chip.dontAsk", tone: "coral" } });
  assert.deepEqual(headerParts({ quiet: false, mode: "ask" }), { identity: true, chip: undefined });
});

test("HM-BOT-01: every way into Hermit's chat leaves the roster beneath it", () => {
  assert.deepEqual(hermitChatSteps("onboarding"), [{ kind: "replace", href: "/" }, { kind: "push", href: hermitChatHref }]);
  assert.deepEqual(hermitChatSteps("stack"), [{ kind: "dismissAll" }, { kind: "push", href: hermitChatHref }]);
});

test("HM-BOT-01 (final review I1): a row with no turn shows no time, so Hermit's fresh row never reads 1969", () => {
  assert.equal(rowTime(row({ lastAt: 0 })), undefined);
  assert.equal(rowTime(row({ lastAt: 1 })), undefined);
  assert.equal(rowTime(row({ lastAt: 5000, preview: { who: "bot", text: "hola" } })), 5000);
});

test("HM-BOT-01 (#102): a status replaces the bot's words with code's, needs your OK first in tone", () => {
  const words = { who: "bot" as const, text: "Encontré tres ofertas." };
  assert.deepEqual(rowLine(row({ preview: words, status: "needs_ok" })), { key: "HM-BOT-01.status.needsOk", tone: "amber" });
  assert.deepEqual(rowLine(row({ preview: words, status: "new_result" })), { key: "HM-BOT-01.status.newResult", tone: "accent" });
  assert.deepEqual(rowLine(row({ preview: words, status: "working" })), { key: "HM-BOT-01.status.working", tone: "soft" });
  // No status: the latest words, as before.
  assert.deepEqual(rowLine(row({ preview: words })), { text: "Encontré tres ofertas." });
  // A row with a status still has a time: its last turn's, else none.
  assert.equal(rowTime(row({ lastAt: 0, status: "working" })), undefined);
});

test("HM-BOT-01 (#102): the unread badge shows a count only when there is one, capped at 99+", () => {
  assert.equal(unreadBadge(0), undefined);
  assert.equal(unreadBadge(2), "2");
  assert.equal(unreadBadge(99), "99");
  assert.equal(unreadBadge(140), "99+");
});

test("HM-BOT-01 (#102): TalkBack hears the status and the unread count after the time", () => {
  const words = { primary: "coordinador", pinned: "Fijado" };
  assert.equal(
    rowSpoken({ name: "Viajes", primary: false, preview: "Nuevo resultado", time: "10:00", unread: "2 sin leer", pinned: true }, words),
    "Viajes, Nuevo resultado, 10:00, 2 sin leer, Fijado",
  );
  assert.equal(rowSpoken({ name: "Recetas", primary: false, preview: "Necesita tu OK", time: "", pinned: false }, words), "Recetas, Necesita tu OK");
});
