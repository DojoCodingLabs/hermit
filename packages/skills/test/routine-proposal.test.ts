/**
 * Multi-bot wave 2 (#98, spec 6.7 and 6.8, decided in #80 and #83): propose_routine. A bot proposes a routine for itself
 * from its chat; the model gives the instruction and the words for when, and code reads them. It creates nothing.
 */
import { expect, test } from "vitest";
import { tierOf } from "@hermit/core";
import { MAX_ROUTINE_INSTRUCTION_CHARS, MAX_ROUTINE_WHEN_CHARS, proposeRoutineDef, routineWords } from "../src/bots.ts";

test("propose_routine is a read, tier low, in no group: it only shows a card", () => {
  expect([proposeRoutineDef.id, proposeRoutineDef.risk, tierOf(proposeRoutineDef), proposeRoutineDef.group, proposeRoutineDef.producesUntrusted]).toEqual(["propose_routine", "read", "low", undefined, false]);
});

test("its arguments are the instruction and the words for when, nothing else: no bot, no rule, no time", () => {
  const args = proposeRoutineDef.args as { properties: Record<string, object>; required: string[]; additionalProperties: boolean };
  expect(Object.keys(args.properties)).toEqual(["instruction", "when"]);
  expect([args.required, args.additionalProperties]).toEqual([["instruction", "when"], false]);
  expect(args.properties.instruction).toMatchObject({ type: "string", maxLength: MAX_ROUTINE_INSTRUCTION_CHARS });
  expect(args.properties.when).toMatchObject({ type: "string", maxLength: MAX_ROUTINE_WHEN_CHARS });
});

test("its menu line names the phrases in both languages and says nothing is created until Create", () => {
  expect(proposeRoutineDef.menuLine).toContain("cada hora");
  expect(proposeRoutineDef.menuLine).toContain("todos los días a las 8");
  expect(proposeRoutineDef.menuLine).toContain("every morning");
  expect(proposeRoutineDef.menuLine).toMatch(/nothing is created until the user taps Create/);
  // Reminders stay reminders: the line sends one-off alerts elsewhere.
  expect(proposeRoutineDef.menuLine).toMatch(/not for one-off reminders/i);
});

test("code reads the when words and keeps the routine's words as instruction plus when", () => {
  expect(routineWords("Revisa los precios de vuelos a Lisboa", "cada hora")).toEqual({
    ok: true, words: "Revisa los precios de vuelos a Lisboa cada hora", rule: { kind: "every_minutes", minutes: 60 },
  });
  expect(routineWords("Check my inbox and tell me what matters.", "every morning")).toEqual({
    ok: true, words: "Check my inbox and tell me what matters every morning", rule: { kind: "daily", hour: 8, minute: 0 },
  });
});

test("an instruction that already says when is kept as it is, when it reads the same", () => {
  expect(routineWords("revisa mi bandeja cada mañana", "cada mañana")).toEqual({ ok: true, words: "revisa mi bandeja cada mañana", rule: { kind: "daily", hour: 8, minute: 0 } });
});

test("words code can't read, or that read differently once joined, are refused: it asks, never guesses", () => {
  expect(routineWords("Recuérdame la reunión", "mañana a las 8")).toEqual({ ok: false, code: "unrecognized_schedule" });
  expect(routineWords("Revisa los precios", "")).toEqual({ ok: false, code: "empty" });
  expect(routineWords("", "cada hora")).toEqual({ ok: false, code: "no_instruction" });
  // The instruction's own time makes the joined words a rule they aren't: asked, not saved as something else.
  expect(routineWords("Revisa los precios los lunes", "cada hora")).toEqual({ ok: false, code: "unsupported_combination" });
  expect(routineWords("Revisa los precios todos los días a las 9", "cada viernes")).toEqual({ ok: false, code: "unsupported_combination" });
  expect(routineWords("Check prices", "on Monday")).toEqual({ ok: false, code: "unrecognized_schedule" });
});
