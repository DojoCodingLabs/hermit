import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { linksIn, slug } from "./docs-links.mjs";

test("linksIn returns the targets of inline links in order", () => {
  const md = "See [the guide](docs/guide.md) and [a section](docs/guide.md#setup), or the [site](https://example.com).";
  assert.deepEqual(linksIn(md), ["docs/guide.md", "docs/guide.md#setup", "https://example.com"]);
});

test("linksIn returns https and mailto links so the caller can skip them", () => {
  assert.deepEqual(linksIn("[site](https://example.com) and [mail](mailto:ana@example.com)"), ["https://example.com", "mailto:ana@example.com"]);
});

test("linksIn skips a link inside a fenced code block", () => {
  const md = ["[real](real.md)", "```", "[fake](missing.md)", "```", "[also real](also-real.md)"].join("\n");
  assert.deepEqual(linksIn(md), ["real.md", "also-real.md"]);
});

test("linksIn skips a link inside inline code", () => {
  assert.deepEqual(linksIn("Run `[fake](missing.md)` then see [real](real.md)."), ["real.md"]);
});

test("linksIn takes the target before a title", () => {
  assert.deepEqual(linksIn('[guide](docs/guide.md "The guide")'), ["docs/guide.md"]);
});

test("slug makes the GitHub anchor for a heading", () => {
  assert.equal(slug("How to propose work"), "how-to-propose-work");
  assert.equal(slug("What's new in Wave 1: agent core"), "whats-new-in-wave-1-agent-core");
});

test("slug keeps accents", () => {
  assert.equal(slug("Qué hace"), "qué-hace");
});

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The anchors a Markdown text actually has: its headings outside code fences, slugged as GitHub slugs them, with the
 *  repeats suffixed -1, -2 and so on, as GitHub does. */
function headingSlugs(text) {
  const slugs = new Set();
  const seen = new Map();
  let fence = null;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (!heading) continue;
    const plain = heading[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, "")
      .replace(/[`*~]/g, "");
    const base = slug(plain);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    slugs.add(count === 0 ? base : `${base}-${count}`);
  }
  return slugs;
}

test("every relative link in the tracked Markdown points at a file that exists, and its anchor at a heading", () => {
  const files = execFileSync("git", ["ls-files", "*.md"], { cwd: root, encoding: "utf8" }).trim().split(/\r?\n/).filter(Boolean);
  assert.ok(files.length > 0, "git ls-files found no Markdown files");
  const cache = new Map();
  const anchorsOf = (abs) => {
    if (!cache.has(abs)) cache.set(abs, headingSlugs(readFileSync(abs, "utf8")));
    return cache.get(abs);
  };
  const decode = (v) => {
    try { return decodeURIComponent(v); } catch { return v; }
  };
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8");
    for (const target of linksIn(text)) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) continue;
      const hash = target.indexOf("#");
      const pathPart = hash >= 0 ? target.slice(0, hash) : target;
      const anchor = hash >= 0 ? target.slice(hash + 1) : "";
      const abs = pathPart ? resolve(join(root, dirname(file)), decode(pathPart)) : join(root, file);
      assert.ok(existsSync(abs), `${file}: link "${target}" does not point at an existing file`);
      if (anchor && abs.toLowerCase().endsWith(".md")) {
        assert.ok(anchorsOf(abs).has(decode(anchor)), `${file}: link "${target}" points at an anchor no heading in ${pathPart || file} has`);
      }
    }
  }
});
