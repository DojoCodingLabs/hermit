import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const run = (args) => spawnSync(process.execPath, [join(here, "words.mjs"), ...args], { cwd: here, encoding: "utf8" });
const noStack = (text) => !text.split("\n").some((l) => l.startsWith("    at "));

test("--help and -h print a usage line and exit 0", () => {
  for (const flag of ["--help", "-h"]) {
    const r = run([flag]);
    assert.equal(r.status, 0, `${flag} stderr: ${r.stderr}`);
    assert.ok(r.stdout.startsWith("usage:"), `${flag} stdout: ${r.stdout}`);
    assert.ok(noStack(r.stdout + r.stderr), `${flag} stack trace showed`);
  }
});

test("no arguments, or only one, print the usage line to stderr and exit 1 with no stack trace", () => {
  for (const args of [[], ["dist"]]) {
    const r = run(args);
    assert.equal(r.status, 1, `${args} stdout: ${r.stdout} stderr: ${r.stderr}`);
    assert.ok(r.stderr.includes("usage: node words.mjs <dist dir> <out.json>"), `${args} stderr: ${r.stderr}`);
    assert.ok(noStack(r.stderr), `${args} stack trace showed`);
  }
});

test("a folder with no index.html stops with a short message naming it, before any browser starts", () => {
  const dir = mkdtempSync(join(tmpdir(), "hermit-words-"));
  try {
    const r = run([dir, "out.json"]);
    assert.equal(r.status, 1, `stdout: ${r.stdout} stderr: ${r.stderr}`);
    assert.ok(r.stderr.includes(dir), `stderr does not name the folder: ${r.stderr}`);
    assert.ok(r.stderr.includes("pnpm build"), `stderr does not say to build: ${r.stderr}`);
    assert.ok(noStack(r.stderr), `stack trace showed: ${r.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
