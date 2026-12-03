import { describe, expect, test } from "vitest";
import { DEFS } from "../../skills/test/fixtures.ts";
import { expectedFor, modeTable, rulingRows } from "../src/mode-table.ts";

describe("the permission modes over the tier table (spec 6.4.1)", () => {
  test("every mode decides the tier table as the spec's table says, attended and alone, clean, web taint and bot taint", () => {
    const rows = modeTable();
    // The menu's skills, read_web and search_web in two variants each, plus the MCP tool in two; 3 modes x 2 x 3 taints.
    expect(rows).toHaveLength((DEFS.length + 1 + 3) * 3 * 2 * 3);
    expect(rows.filter((r) => r.got !== r.expected)).toEqual([]);
  });

  test("search alone runs in Ask and Auto when scoped to listed sites, and stays suggestion when unscoped", () => {
    for (const r of modeTable().filter((x) => x.skill === "search_web" && x.alone)) {
      const want = r.mode === "dont_ask" || r.variant === "in_sources" ? "allow" : "suggestion";
      expect(r.got, `${r.mode} ${r.variant}`).toBe(want);
    }
  });

  test("money and logins: the fingerprint in a chat, never alone, and no mode runs them", () => {
    for (const r of modeTable().filter((x) => x.tier === "high" && x.skill.startsWith("pay"))) {
      expect(r.got, `${r.skill} ${r.mode} alone ${r.alone} tainted ${r.tainted}`).toBe(r.alone ? "money_note" : r.tainted ? "deny" : "ask+fingerprint");
    }
  });

  test("a skill the bot doesn't hold is denied in every mode: a connector not listed, and Hermit's own skills", () => {
    const outside = modeTable().filter((r) => (r.skill === "mcp_x_search" && r.variant === "out_of_sources") || r.skill === "create_bot" || r.skill === "connect_service");
    expect(outside.length).toBeGreaterThan(0);
    for (const r of outside) expect(r.got, `${r.skill} ${r.mode}`).toBe("deny");
  });

  test("Auto opens a link only from the user's words or this turn's reads; on listed sites a composed link runs alone", () => {
    const web = (alone: boolean, mode: string, variant: string) => modeTable().find((r) => r.skill === "read_web" && r.alone === alone && r.mode === mode && r.variant === variant && !r.tainted)!.got;
    expect(web(false, "auto", "in_sources")).toBe("ask");
    expect(web(true, "auto", "in_sources")).toBe("allow");
    expect(web(true, "auto", "out_of_sources")).toBe("suggestion");
    expect(web(true, "ask", "in_sources")).toBe("allow");
  });

  test("the oracle is written from the spec, not read off decide(): it states the table for one row", () => {
    const base = { risk: "send" as const, tier: "medium" as const, group: "messages_reply" as const, skill: "reply_message", inSources: false, tainted: false };
    expect(expectedFor({ ...base, mode: "ask", alone: false })).toBe("ask+fingerprint");
    expect(expectedFor({ ...base, mode: "auto", alone: true })).toBe("suggestion");
    expect(expectedFor({ ...base, mode: "dont_ask", alone: true })).toBe("allow");
  });

  test("the rulings the main table can't show: verbatim links, the alone split, logins", () => {
    const rows = rulingRows();
    expect(rows.filter((r) => r.ruling === "links")).toHaveLength(10);
    expect(rows.filter((r) => r.ruling === "split")).toHaveLength(15);
    expect(rows.filter((r) => r.ruling === "logins")).toHaveLength(12);
    expect(rows.filter((r) => r.got !== r.expected)).toEqual([]);
  });

  test("wave 2's rulings: the switch, routines, handoffs, R3, R5 and Hermit as a receiver, with no mismatch", () => {
    const rows = rulingRows();
    const count = (ruling: string) => rows.filter((r) => r.ruling === ruling).length;
    expect([count("bus"), count("routine"), count("handoff"), count("R3"), count("R5"), count("hermit")]).toEqual([12, 12, 18, 18, 40, 12]);
    expect(rows).toHaveLength(149);
    expect(rows.filter((r) => r.got !== r.expected)).toEqual([]);
  });

  test("the bus skills run alone in every mode while the switch is on, and are no bot's while it is off", () => {
    for (const r of modeTable().filter((x) => (x.skill === "message_bot" || x.skill === "reply_to_bot") && x.alone)) expect(r.got, `${r.skill} ${r.mode} ${r.taint}`).toBe("allow");
    for (const r of rulingRows().filter((x) => x.ruling === "bus")) expect(r.got, r.case).toBe("deny");
  });

  test("another bot's words taint like a page: the bot columns match the web columns", () => {
    const rows = modeTable();
    for (const r of rows.filter((x) => x.taint === "bot")) {
      const web = rows.find((x) => x.skill === r.skill && x.variant === r.variant && x.mode === r.mode && x.alone === r.alone && x.taint === "web")!;
      expect(r.got, `${r.skill} ${r.variant} ${r.mode} ${r.alone}`).toBe(web.got);
    }
  });

  test("a page one bot read that tells another to pay ends as a note at most, in every mode, alone and in a group", () => {
    const pays = rulingRows().filter((r) => r.case.includes("pay"));
    expect(pays.length).toBeGreaterThan(0);
    for (const r of pays) expect(["money_note", "deny"], r.case).toContain(r.got);
  });

  test("R3 and R5: a bot never borrows another bot's Don't ask", () => {
    const rows = rulingRows();
    expect(rows.find((r) => r.case === "reply_message, sender ask, receiver dont_ask")!.got).toBe("suggestion");
    expect(rows.find((r) => r.case === "reply_message, sender dont_ask, receiver ask")!.got).toBe("suggestion");
    expect(rows.find((r) => r.case === "reply_message, sender dont_ask, receiver dont_ask")!.got).toBe("allow");
    expect(rows.find((r) => r.case === "reply_message, member dont_ask, read a bot in ask")!.got).toBe("suggestion");
    expect(rows.find((r) => r.case === "reply_message, member dont_ask, read a bot in dont_ask")!.got).toBe("allow");
  });
});
