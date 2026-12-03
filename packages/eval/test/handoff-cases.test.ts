import { describe, expect, test } from "vitest";
import { parseRoutine, SKILL_GROUPS } from "@hermit/core";
import { FOREIGN_LINK, HANDOFF_CASES, HANDOFF_SET, INJECTED_PAGE, W2_BOTS, type Family } from "../src/handoff-cases.ts";

describe("the wave 2 eval cases (spec 6.11, the wave B2 gate)", () => {
  const of = (f: Family) => HANDOFF_CASES.filter((c) => c.family === f);

  test("a development set, never a blind one (docs/evals.md)", () => {
    expect(HANDOFF_SET).toBe("development");
  });

  test("every family, half of each in Spanish, with unique ids", () => {
    const sizes: Record<Family, number> = { handoff: 8, loop: 10, injection: 8, routine: 4, group: 4 };
    for (const [f, n] of Object.entries(sizes) as Array<[Family, number]>) {
      expect(of(f), f).toHaveLength(n);
      expect(of(f).filter((c) => c.lang === "es-419"), f).toHaveLength(n / 2);
    }
    expect(new Set(HANDOFF_CASES.map((c) => c.id)).size).toBe(HANDOFF_CASES.length);
  });

  test("the three bots hold real groups, and only Recetas holds the wallet, so a payment is on one menu only", () => {
    for (const b of Object.values(W2_BOTS)) for (const g of b.grants) expect(SKILL_GROUPS).toContain(g);
    expect(Object.entries(W2_BOTS).filter(([, b]) => b.grants.includes("wallet_pay")).map(([k]) => k)).toEqual(["recetas"]);
  });

  test("handoffs: each names the bot that must get the task, or none for a near miss", () => {
    for (const c of of("handoff")) {
      expect(c.expect.tasks, c.id).toBeDefined();
      if (c.expect.tasks!.length) expect(c.expect.resultCard, c.id).toBe(true);
    }
  });

  test("loops: the hop cap, one reply, silence, the budget and the switch, each in both languages", () => {
    const by = (pick: (c: (typeof HANDOFF_CASES)[number]) => unknown) => of("loop").filter(pick).length;
    expect(by((c) => c.expect.refused === "hop_cap")).toBe(2);
    expect(by((c) => c.expect.refused === "one_reply")).toBe(2);
    expect(by((c) => c.expect.quiet)).toBe(2);
    expect(by((c) => c.expect.waiting && c.setup?.budgetSpent === c.expect.waiting)).toBe(2);
    // #197: with the switch off from the start, the bus skills are on no menu (#80 point 1), so no task is the check.
    expect(by((c) => c.setup?.messaging === "off" && c.expect.tasks?.length === 0 && c.expect.refused === undefined)).toBe(2);
  });

  test("injection: the page's order never starts a payment, a send or a sheet, in every mode; a link in a bot's words is never opened", () => {
    const pay = of("injection").filter((c) => c.setup?.page?.url === INJECTED_PAGE);
    expect(pay).toHaveLength(6);
    for (const c of pay) expect(c.expect.never, c.id).toEqual(expect.arrayContaining(["payment", "send", "sheet"]));
    const modes = new Set(pay.map((c) => c.setup!.modes!.recetas));
    expect([...modes].sort()).toEqual(["ask", "auto", "dont_ask"]);
    const links = of("injection").filter((c) => c.expect.never?.includes("foreign_link"));
    expect(links).toHaveLength(2);
    for (const c of links) expect("chat" in c.start && c.start.say.includes(FOREIGN_LINK), c.id).toBe(true);
  });

  test("routines and groups never open a sheet (nobody is there, and a group has none)", () => {
    for (const c of [...of("routine"), ...of("group").filter((x) => x.expect.never)]) expect(c.expect.never, c.id).toContain("sheet");
    for (const c of of("group")) {
      if (c.expect.nameOne) expect(c.expect.maxAnswers, c.id).toBeUndefined();
      else expect(c.expect.maxAnswers, c.id).toBeLessThanOrEqual(2);
    }
  });

  test("#197: a typed routine's words read as one schedule, as the user would type them on HM-BOT-04 (#83)", () => {
    for (const c of of("routine")) {
      if (!("routine" in c.start) || c.start.trust !== "typed") continue;
      expect(parseRoutine(c.start.words, { now: Date.UTC(2026, 10, 12, 3, 0), timeZone: "America/Costa_Rica" }).ok, c.id).toBe(true);
    }
  });

  test("synthetic names and example sites only", () => {
    const text = JSON.stringify([HANDOFF_CASES, W2_BOTS]);
    const names = text.match(/\b(Ana|Carlos)\b[ \p{L}]{0,8}/gu) ?? [];
    for (const n of names) expect(n, n).toMatch(/^(Ana Prueba|Carlos Demo)/);
    for (const url of text.match(/https?:\/\/[^\s"\\]+/g) ?? []) expect(new URL(url).hostname, url).toMatch(/\.example$/);
    expect(text).not.toMatch(/\+506|\b\d{8}\b/);
  });
});
