// #227: which shots a run takes. Pure picking, so the filter can be checked without a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickShots } from "./pick.mjs";

const shots = [
  { file: "about", themes: ["light", "dark"], langs: ["es-419", "en"] },
  { file: "wallet-home", themes: ["light"], langs: ["es-419"] },
  { file: "bot-chat", themes: ["dark"], langs: ["en", "es-419"] },
];

test("no filter keeps every theme and language of every shot, in order", () => {
  const picked = pickShots(shots, undefined);
  assert.deepEqual(picked.map((p) => p.file), [
    "about-light-es-419.png",
    "about-light-en.png",
    "about-dark-es-419.png",
    "about-dark-en.png",
    "wallet-home-light-es-419.png",
    "bot-chat-dark-en.png",
    "bot-chat-dark-es-419.png",
  ]);
  assert.equal(picked[0].shot, shots[0]);
  assert.deepEqual(picked.map((p) => [p.theme, p.lang]), [
    ["light", "es-419"],
    ["light", "en"],
    ["dark", "es-419"],
    ["dark", "en"],
    ["light", "es-419"],
    ["dark", "en"],
    ["dark", "es-419"],
  ]);
});

test("an empty filter is no filter, as the loop in shoot.mjs treats it", () => {
  assert.equal(pickShots(shots, "").length, 7);
});

test("a filter keeps only the files that contain it", () => {
  assert.deepEqual(pickShots(shots, "wallet").map((p) => p.file), ["wallet-home-light-es-419.png"]);
  assert.equal(pickShots(shots, "about").length, 4);
  // The filter matches the whole file name, theme and language included, as before.
  assert.deepEqual(pickShots(shots, "dark-en").map((p) => p.file), ["about-dark-en.png", "bot-chat-dark-en.png"]);
});

test("a filter that matches nothing gives an empty list", () => {
  assert.deepEqual(pickShots(shots, "abuot"), []);
  assert.deepEqual(pickShots(shots, "nothing-matches-this"), []);
});
