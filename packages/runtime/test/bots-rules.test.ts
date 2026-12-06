import { describe, expect, test } from "vitest";
import type { AloneTurnResult } from "../src/alone-turns.ts";
import { ROUTINE_RUN_REASONS, ROSTER_STATUSES } from "../src/bot-api.ts";
import { isModeSetting, rosterStatus, runEnd } from "../src/bots.ts";

const turn = (over: Partial<AloneTurnResult>): AloneTurnResult => ({
  kind: "final",
  sessionId: "s1",
  modelCalls: 1,
  executed: [],
  blocked: [],
  untrusted: false,
  reads: [],
  ...over,
});

describe("runEnd", () => {
  test("a final turn is done, with no reason", () => {
    expect(runEnd(turn({ kind: "final" }))).toEqual({ state: "done", changed: false });
  });

  test("changed is true when a step ran ok or a step is blocked, and false when every step failed", () => {
    expect(runEnd(turn({ executed: [{ skill: "notes_save", ok: true }] })).changed).toBe(true);
    expect(runEnd(turn({ executed: [{ skill: "notes_save", ok: false }, { skill: "mail_read", ok: false }] })).changed).toBe(false);
    expect(runEnd(turn({ blocked: [{ skill: "mail_send", reason: "needs your approval" }] })).changed).toBe(true);
    expect(runEnd(turn({ kind: "error", code: "model_error", executed: [{ skill: "notes_save", ok: true }] }))).toEqual({
      state: "failed",
      reason: "model_error",
      changed: true,
    });
  });

  test("an error turn fails with its code as the reason, or error when it has none", () => {
    for (const code of ["max_steps", "repair_failed", "model_error"] as const) {
      expect(runEnd(turn({ kind: "error", code }))).toEqual({ state: "failed", reason: code, changed: false });
    }
    expect(runEnd(turn({ kind: "error" }))).toEqual({ state: "failed", reason: "error", changed: false });
  });

  test("needs_user, budget and stopped fail with their own kind as the reason", () => {
    for (const kind of ["needs_user", "budget", "stopped"] as const) {
      expect(runEnd(turn({ kind }))).toEqual({ state: "failed", reason: kind, changed: false });
    }
  });

  test("every reason runEnd returns is a routine run reason", () => {
    const cases: AloneTurnResult[] = [
      turn({ kind: "final" }),
      turn({ kind: "error", code: "max_steps" }),
      turn({ kind: "error", code: "repair_failed" }),
      turn({ kind: "error", code: "model_error" }),
      turn({ kind: "error" }),
      turn({ kind: "needs_user" }),
      turn({ kind: "budget" }),
      turn({ kind: "stopped" }),
    ];
    for (const out of cases) {
      const { reason } = runEnd(out);
      if (reason !== undefined) expect(ROUTINE_RUN_REASONS).toContain(reason);
    }
  });
});

describe("rosterStatus", () => {
  test("the most pressing status wins, in ROSTER_STATUSES order", () => {
    expect(rosterStatus({ waiting: 2, results: 3, working: true })).toBe("needs_ok");
    expect(rosterStatus({ waiting: 0, results: 1, working: true })).toBe("new_result");
    expect(rosterStatus({ waiting: 0, results: 0, working: true })).toBe("working");
    expect(rosterStatus({ waiting: 0, results: 0, working: false })).toBeUndefined();
    expect([
      rosterStatus({ waiting: 1, results: 1, working: true }),
      rosterStatus({ waiting: 0, results: 1, working: true }),
      rosterStatus({ waiting: 0, results: 0, working: true }),
    ]).toEqual([...ROSTER_STATUSES]);
  });
});

describe("isModeSetting", () => {
  test("only the global mode and per-bot mode keys are mode settings", () => {
    expect(isModeSetting("bots.mode")).toBe(true);
    expect(isModeSetting("bots.mode.b1")).toBe(true);
    expect(isModeSetting("bots.modes")).toBe(false);
    expect(isModeSetting("bots")).toBe(false);
    expect(isModeSetting("bots.mode_x")).toBe(false);
    expect(isModeSetting("appearance.theme")).toBe(false);
  });
});
