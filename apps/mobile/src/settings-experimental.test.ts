import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #27: the bench screens in Settings wear an Experimental label, and TalkBack reads it.
const screen = readFileSync(new URL("./app/settings.tsx", import.meta.url), "utf8");
const locale = (name: string) => JSON.parse(readFileSync(new URL(`../../../packages/copy/locales/${name}.json`, import.meta.url), "utf8")) as Record<string, string>;

test("common.experimental reads Experimental in both locales", () => {
  assert.equal(locale("en")["common.experimental"], "Experimental");
  assert.equal(locale("es-419")["common.experimental"], "Experimental");
});

test("the four bench rows are marked experimental, next to their titles", () => {
  for (const [key, route] of [
    ["HM-SET-01.webTasks", "/browser"],
    ["HM-CONN-04.title", "/connect"],
    ["HM-CONN-03.title", "/mcp"],
    ["HM-CONN-05.title", "/sign-in-options"],
  ] as const) {
    assert.match(screen, new RegExp(`link\\("[^"]+", "${key.replace(".", "\\.")}", "${route.replace("/", "\\/")}", undefined, true\\)`), `${key} ${route}`);
  }
  assert.match(screen, /const tag = experimental \? t\("common\.experimental"\) : undefined;/);
  assert.match(screen, /<TitleLine title=\{title\} aside=\{tag\} \/>/);
});

test("the experimental tag is part of the row's accessibility label", () => {
  assert.match(screen, /a11y: `\$\{title\}: \$\{tag\}`/);
});
