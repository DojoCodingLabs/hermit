import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeSite, SHELL_COLORS, SHELL_SHAPES } from "@hermit/core/bots";
import { fromTemplate, formProblems } from "./bot-form-view.ts";
import { BLANK_LOOK, BOT_TEMPLATES, TEMPLATE_LOOKS } from "./bot-templates.ts";

const locale = (name: string) => JSON.parse(readFileSync(new URL(`../../../packages/copy/locales/${name}.json`, import.meta.url), "utf8")) as Record<string, string>;
const locales = [
  ["es-419", locale("es-419")],
  ["en", locale("en")],
] as const;

test("HM-BOT-03: the template ids are unique and TEMPLATE_LOOKS has exactly those ids", () => {
  const ids = BOT_TEMPLATES.map((tpl) => tpl.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(Object.keys(TEMPLATE_LOOKS).sort(), [...ids].sort());
});

test("HM-BOT-03: every template look and the blank look wear a known shape and color", () => {
  for (const [id, look] of Object.entries(TEMPLATE_LOOKS)) {
    assert.ok((SHELL_SHAPES as readonly string[]).includes(look.shape), `${id} shape ${look.shape}`);
    assert.ok((SHELL_COLORS as readonly string[]).includes(look.color), `${id} color ${look.color}`);
  }
  assert.ok((SHELL_SHAPES as readonly string[]).includes(BLANK_LOOK.shape), `blank shape ${BLANK_LOOK.shape}`);
  assert.ok((SHELL_COLORS as readonly string[]).includes(BLANK_LOOK.color), `blank color ${BLANK_LOOK.color}`);
});

test("HM-BOT-03: no two templates wear the same look, and the blank look is different from all of them", () => {
  const pairs = Object.values(TEMPLATE_LOOKS).map((look) => `${look.shape}/${look.color}`);
  assert.equal(new Set(pairs).size, pairs.length);
  assert.ok(!pairs.includes(`${BLANK_LOOK.shape}/${BLANK_LOOK.color}`));
});

test("HM-BOT-03: every template site is already written the way the form keeps it", () => {
  for (const tpl of BOT_TEMPLATES) for (const site of tpl.sites) assert.equal(normalizeSite(site), site, `${tpl.id} ${site}`);
});

test("HM-BOT-03: each template's form passes the form's own checks in both languages", () => {
  for (const [name, dict] of locales) {
    const t = (key: string) => dict[key] ?? key;
    for (const tpl of BOT_TEMPLATES) {
      assert.deepEqual(formProblems(fromTemplate(tpl.id, t, TEMPLATE_LOOKS[tpl.id])), [], `${name} ${tpl.id}`);
    }
  }
});
