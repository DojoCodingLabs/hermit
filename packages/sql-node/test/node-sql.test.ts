import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { nodeSql } from "../src/index.ts";

describe("nodeSql", () => {
  test("exec and query round trip with params", async () => {
    const db = nodeSql();
    await db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)");
    await db.exec("INSERT INTO t (name) VALUES (?)", ["Ana"]);
    expect(await db.query<{ name: string }>("SELECT name FROM t WHERE id = ?", [1])).toEqual([{ name: "Ana" }]);
  });

  test("query returns plain objects", async () => {
    const db = nodeSql();
    const [row] = await db.query<object>("SELECT 1 AS one");
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
  });

  test("transaction rolls back on error", async () => {
    const db = nodeSql();
    await db.exec("CREATE TABLE t (v INTEGER)");
    await expect(db.transaction(async (tx) => {
      await tx.exec("INSERT INTO t VALUES (1)");
      throw new Error("boom");
    })).rejects.toThrow("boom");
    expect(await db.query("SELECT * FROM t")).toEqual([]);
  });

  test("fts5 matches without accents", async () => {
    const db = nodeSql();
    await db.exec("CREATE VIRTUAL TABLE f USING fts5(body, tokenize='unicode61 remove_diacritics 2')");
    await db.exec("INSERT INTO f VALUES (?), (?)", ["Mi pasaporte vence en marzo", "llamar a mamá"]);
    expect(await db.query("SELECT body FROM f WHERE f MATCH ?", ["pasaporte"])).toHaveLength(1);
    expect(await db.query("SELECT body FROM f WHERE f MATCH ?", ["mama"])).toHaveLength(1);
  });

  test("concurrent transactions run one after another", async () => {
    const db = nodeSql();
    await db.exec("CREATE TABLE t (v INTEGER)");
    const slow = (v: number) => db.transaction(async (tx) => {
      await tx.exec("INSERT INTO t VALUES (?)", [v]);
      await new Promise((r) => setTimeout(r, 5));
    });
    await Promise.all([slow(1), slow(2)]);
    expect(await db.query("SELECT v FROM t ORDER BY v")).toEqual([{ v: 1 }, { v: 2 }]);
  });

  test("a transaction that succeeds returns its value, and its rows are there after it", async () => {
    const db = nodeSql();
    await db.exec("CREATE TABLE t (v INTEGER)");
    await expect(db.transaction(async (tx) => {
      await tx.exec("INSERT INTO t VALUES (?)", [7]);
      return "made up";
    })).resolves.toBe("made up");
    expect(await db.query("SELECT v FROM t")).toEqual([{ v: 7 }]);
  });

  test("the queue keeps going after a transaction fails and rolls back", async () => {
    const db = nodeSql();
    await db.exec("CREATE TABLE t (v INTEGER)");
    const fails = db.transaction(async (tx) => {
      await tx.exec("INSERT INTO t VALUES (?)", [1]);
      throw new Error("made up failure");
    });
    const commits = db.transaction(async (tx) => {
      await tx.exec("INSERT INTO t VALUES (?)", [2]);
    });
    // The second transaction is already waiting in the queue when the first fails.
    const [first, second] = await Promise.allSettled([fails, commits]);
    expect(first.status).toBe("rejected");
    expect(second.status).toBe("fulfilled");
    await expect(fails).rejects.toThrow("made up failure");
    expect(await db.query("SELECT v FROM t")).toEqual([{ v: 2 }]);
  });

  test("exec with no parameters runs several statements in one string", async () => {
    const db = nodeSql();
    await db.exec("CREATE TABLE items (id INTEGER); CREATE TABLE boxes (id INTEGER); INSERT INTO items VALUES (1)");
    expect(await db.query("SELECT id FROM items")).toEqual([{ id: 1 }]);
    expect(await db.query("SELECT id FROM boxes")).toEqual([]);
    // An empty parameter array behaves like no parameters: several statements still run.
    await db.exec("CREATE TABLE jars (id INTEGER); CREATE TABLE lids (id INTEGER); INSERT INTO jars VALUES (2)", []);
    expect(await db.query("SELECT id FROM jars")).toEqual([{ id: 2 }]);
    expect(await db.query("SELECT id FROM lids")).toEqual([]);
  });

  test("query with no matching rows gives an empty array", async () => {
    const db = nodeSql();
    await db.exec("CREATE TABLE t (v INTEGER)");
    await db.exec("INSERT INTO t VALUES (?)", [3]);
    expect(await db.query("SELECT v FROM t WHERE v = ?", [4])).toEqual([]);
  });

  test("a database on disk keeps its rows after close", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hermit-sql-"));
    const path = join(dir, "made-up.db");
    const db = nodeSql(path);
    await db.exec("CREATE TABLE t (v INTEGER)");
    await db.exec("INSERT INTO t VALUES (?)", [9]);
    db.close();
    const reopened = nodeSql(path);
    try {
      expect(await reopened.query("SELECT v FROM t")).toEqual([{ v: 9 }]);
    } finally {
      reopened.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("query and exec reject after close", async () => {
    const db = nodeSql();
    await db.exec("CREATE TABLE t (v INTEGER)");
    db.close();
    await expect(db.query("SELECT v FROM t")).rejects.toThrow("database is not open");
    await expect(db.exec("INSERT INTO t VALUES (1)")).rejects.toThrow("database is not open");
  });
});
