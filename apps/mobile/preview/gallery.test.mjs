// #268: out/index.html, the page writeIndex writes after a run of the preview harness, checked without a browser and
// without a build. Each test calls it with made-up shots in a fresh temp folder (removed at the end), reads the file
// back and asserts on the HTML. gallery.mjs itself is untouched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeIndex } from "./gallery.mjs";

const sections = (html) => html.match(/<section>[\s\S]*?<\/section>/g) ?? [];
const figures = (html) => html.match(/<figure>[\s\S]*?<\/figure>/g) ?? [];

/** Writes the page in its own throwaway folder and returns the HTML. `mockup` also creates mockups/<name> next to the index. */
const run = (shots, mockup) => {
  const dir = mkdtempSync(join(tmpdir(), "hermit-gallery-"));
  try {
    if (mockup) {
      mkdirSync(join(dir, "mockups"));
      writeFileSync(join(dir, "mockups", mockup), "<svg></svg>");
    }
    writeIndex(join(dir, "index.html"), shots);
    return readFileSync(join(dir, "index.html"), "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** A made-up shot with the fields writeIndex reads; nothing real in any of them. */
const shot = (over = {}) => ({
  id: "HM-CHAT-01",
  name: "Hermit chat",
  route: "chat",
  variant: "",
  theme: "light",
  lang: "es-419",
  file: "chat-light-es-419.png",
  errors: [],
  ...over,
});

test("shots with the same id, name and variant share one section; a different variant gets its own", () => {
  const html = run([
    shot({ file: "chat-light-es-419.png" }),
    shot({ theme: "dark", file: "chat-dark-es-419.png" }),
    shot({ variant: "empty", theme: "dark", file: "chat-empty-dark.png" }),
  ]);
  assert.equal(sections(html).length, 2);
  const [base, empty] = sections(html);
  // Both shots of the base state sit under one heading, one figure each.
  assert.equal(figures(base).length, 2);
  assert.ok(base.includes("<h2><span class=\"id\">HM-CHAT-01</span> Hermit chat</h2>"));
  assert.ok(base.includes("src=\"screens/chat-light-es-419.png\""));
  assert.ok(base.includes("src=\"screens/chat-dark-es-419.png\""));
  // The empty state keeps the same id and name but is its own section, with the state named.
  assert.equal(figures(empty).length, 1);
  assert.ok(empty.includes("<code>empty</code>"));
  assert.ok(!base.includes("<code>empty</code>"));
});

test("a name or a note with <, >, & and \" comes out escaped, and no raw <script> from a shot reaches the page", () => {
  const html = run([
    shot({
      name: `A & B <script>alert("gotcha")</script> > "z"`,
      note: `A & B <script>alert("gotcha")</script> > "z"`,
    }),
  ]);
  const escaped = "A &amp; B &lt;script&gt;alert(&quot;gotcha&quot;)&lt;/script&gt; &gt; &quot;z&quot;";
  assert.ok(!html.includes("<script>"), "a raw <script> from a shot reached the page");
  assert.ok(html.includes(`<h2><span class="id">HM-CHAT-01</span> ${escaped}</h2>`), "the name is escaped in the heading");
  assert.ok(html.includes(`. ${escaped}</p>`), "the note is escaped in the meta line");
  assert.ok(html.includes(`alt="HM-CHAT-01 ${escaped}, light, es-419"`), "the name is escaped in the alt text");
});

test('"console errors" appears only for a shot whose errors are not empty', () => {
  const html = run([
    shot({ file: "chat-clean.png" }),
    shot({ theme: "dark", file: "chat-noisy.png", errors: ["boom: the page never answered"] }),
  ]);
  const [clean, noisy] = figures(html);
  assert.ok(!clean.includes("console errors"));
  assert.ok(noisy.includes('title="boom: the page never answered"'));
  assert.ok(noisy.includes(">console errors</span>"));
  assert.equal(figures(html).filter((f) => f.includes("console errors")).length, 1);
});

test('a "full length" link appears only when the shot has one', () => {
  const html = run([
    shot({ file: "chat-short.png" }),
    shot({ theme: "dark", file: "chat-long.png", full: "chat-long-full.png" }),
  ]);
  const [short, long] = figures(html);
  assert.ok(!short.includes("full length"));
  assert.ok(long.includes('<a href="screens/chat-long-full.png">full length</a>'));
  assert.equal(figures(html).filter((f) => f.includes("full length")).length, 1);
});

test("a mockup figure appears only when mockups/<name> sits next to the index", () => {
  const withFile = run([shot({ mockup: "HM-CHAT-01-light-es-419.png" })], "HM-CHAT-01-light-es-419.png");
  const [screen, mock] = figures(withFile);
  assert.equal(figures(withFile).length, 2);
  assert.ok(mock.includes('src="mockups/HM-CHAT-01-light-es-419.png"'));
  assert.ok(mock.includes("<figcaption>mockup</figcaption>"));
  assert.ok(!screen.includes("mockups/"), "the screen figure is not the mockup");
  // The same shot with no mockup file next to the index: the figure is gone.
  const withoutFile = run([shot({ mockup: "HM-CHAT-01-light-es-419.png" })]);
  assert.equal(figures(withoutFile).length, 1);
  assert.ok(!withoutFile.includes('class="mock"'));
  assert.ok(!withoutFile.includes("<figcaption>mockup</figcaption>"));
});
