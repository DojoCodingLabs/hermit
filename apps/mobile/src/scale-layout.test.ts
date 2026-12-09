import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { displayTitleStyle, isStackedRow, nightTimeMinWidth, titleLineLimit } from "./scale-layout.ts";

test("stacked rows turn on at 130% and stay horizontal below", () => {
  assert.equal(isStackedRow(1), false);
  assert.equal(isStackedRow(1.29), false);
  assert.equal(isStackedRow(1.3), true);
  assert.equal(isStackedRow(2), true);
});

test("display titles stay unadjusted up to 170% and cap effective scale at 1.7x at 200%", () => {
  assert.equal(displayTitleStyle(1, 34, 40), undefined);
  assert.equal(displayTitleStyle(1.7, 34, 40), undefined);
  const capped = displayTitleStyle(2, 34, 40);
  assert.deepEqual(capped, { fontSize: 28.9, lineHeight: 34 });
  // Rendered height at 200% stays well above body size (32px) while avoiding single-letter wraps.
  assert.ok(capped!.fontSize * 2 > 56 && capped!.fontSize * 2 < 60);
});

test("TitleLine lifts single-line truncation once rows stack at large font scales", () => {
  assert.equal(titleLineLimit(1, 1), 1);
  assert.equal(titleLineLimit(2, 1), undefined);
  assert.equal(titleLineLimit(2, 2), 2);
});

test("Night shift time inputs keep 96dp at 100% and expand to force wrapping at 200%", () => {
  assert.equal(nightTimeMinWidth(1), 96);
  assert.equal(nightTimeMinWidth(2), 192);
  // Three 192dp inputs cannot squeeze into one ~372dp phone row, preventing HH:MM clipping.
  assert.ok(nightTimeMinWidth(2) * 2 > 372);
});

test("Reminders drops its 2-line limit once rows stack at large font scales", () => {
  const reminders = readFileSync(new URL("./app/reminders.tsx", import.meta.url), "utf8");
  assert.match(reminders, /isStackedRow\(fontScale\)\s*\?\s*undefined\s*:\s*2/);
});

test("Btn clamps its width inside wrapping containers so long 200% labels wrap instead of clipping", () => {
  const kit = readFileSync(new URL("./components/kit.tsx", import.meta.url), "utf8");
  assert.match(kit, /maxWidth:\s*"100%",\s*flexShrink:\s*1/);
});

test("preview shots cover all eight additional everyday screens at 200% text", async () => {
  const { shots } = await import("../preview/shots.mjs");
  const x2 = new Set(shots.filter((s: { fontScale?: number }) => s.fontScale === 2).map((s: { file: string }) => s.file));
  for (const name of [
    "reminders-x2", "calendar-x2", "messages-x2", "mail-x2",
    "vault-x2", "memories-x2", "night-x2", "briefing-x2",
  ]) {
    assert.ok(x2.has(name), `missing 200% shot ${name}`);
  }
});
