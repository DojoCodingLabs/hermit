/** #95 (#79 point 4, slot 21): group chats' tables, and what a delete takes. Synthetic names only. */
import { describe, expect, test } from "vitest";
import { nodeSql } from "@hermit/sql-node";
import { cleanGroupName, createBotsStore, createGroupsStore, createSessions, migrate, MIGRATIONS, GroupError } from "../src/index.ts";

const none = { sites: [], connectors: [] };

async function world() {
  const sql = nodeSql();
  await migrate(sql);
  const bots = createBotsStore(sql, () => 1);
  await bots.create({ id: "b1", name: "Viajes", role: "", grants: ["notes"], sources: none, mode: null });
  await bots.create({ id: "b2", name: "Recetas", role: "", grants: ["notes"], sources: none, mode: null });
  return { sql, bots, groups: createGroupsStore(sql, () => 5), sessions: createSessions(sql, () => 6) };
}

describe("migration 21 (bot_groups)", () => {
  test("a database at 20 applies 21: the groups' tables, sessions.group_id and chat_turns.bot_id", async () => {
    const sql = nodeSql();
    await migrate(sql, MIGRATIONS.filter((m) => m.id <= 20));
    expect(await migrate(sql)).toEqual([21, 22, 23]);
    const cols = async (t: string) => (await sql.query<{ name: string }>(`PRAGMA table_info(${t})`)).map((c) => c.name);
    expect(await cols("bot_groups")).toEqual(["id", "name", "created_at"]);
    expect(await cols("bot_group_members")).toEqual(["group_id", "bot_id", "position"]);
    expect(await cols("sessions")).toContain("group_id");
    expect(await cols("chat_turns")).toContain("bot_id");
  });
});

describe("the groups store", () => {
  test("2 to 6 distinct bots that exist; its chat is a session no bot lists", async () => {
    const { groups, sessions } = await world();
    await expect(groups.create({ id: "g0", sessionId: "s0", name: "x", botIds: ["b1", "b1"] })).rejects.toBeInstanceOf(GroupError);
    await expect(groups.create({ id: "g0", sessionId: "s0", name: "x", botIds: ["b1", "zz"] })).rejects.toMatchObject({ code: "not_found" });
    const g = await groups.create({ id: "g1", sessionId: "s1", name: "  Vaca\nciones ", botIds: ["b2", "b1"] });
    expect(g).toEqual({ id: "g1", name: "Vaca ciones", botIds: ["b2", "b1"], sessionId: "s1", createdAt: 5 });
    expect(await sessions.chats("b1")).toEqual([]);
    expect(await sessions.latest("b1")).toBeUndefined();
  });

  test("deleting a bot takes it out of its groups with its turns there; the group stays", async () => {
    const { sql, bots, groups, sessions } = await world();
    await groups.create({ id: "g1", sessionId: "s1", name: "V", botIds: ["b1", "b2"] });
    await sessions.addTurn("s1", { role: "user", text: "hola", untrusted: false });
    await sessions.addTurn("s1", { role: "assistant", text: "Hola, soy Viajes.", untrusted: false, outcome: "reply", botId: "b1" });
    await bots.remove("b1");
    expect((await groups.get("g1"))!.botIds).toEqual(["b2"]);
    expect((await sessions.groupTurns("s1")).map((t) => t.text)).toEqual(["hola"]);
    expect(await groups.remove("g1")).toBe(true);
    expect(await sql.query("SELECT id FROM sessions WHERE id = 's1'")).toEqual([]);
  });

  test("a name stays on one line and within 40 characters", () => {
    expect(cleanGroupName("a b")).toBe("a b");
    expect([...cleanGroupName("x".repeat(60))]).toHaveLength(40);
  });
});
