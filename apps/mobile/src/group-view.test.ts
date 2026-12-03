import assert from "node:assert/strict";
import { test } from "node:test";
import { afterRemove, applyMention, canCreate, groupRowLine, lineCopy, mentionSuggestions } from "./group-view.ts";

const members = [{ id: "b1", name: "Viajes" }, { id: "b2", name: "Música" }, { id: "b3", name: "Mascotas" }];
const nameOf = (id: string) => members.find((m) => m.id === id)?.name;

test("HM-BOT-05: @ suggests the members whose names start with what follows it, accents and case ignored", () => {
  assert.deepEqual(mentionSuggestions("hola @", members).map((m) => m.id), ["b1", "b2", "b3"]);
  assert.deepEqual(mentionSuggestions("hola @mu", members).map((m) => m.id), ["b2"]);
  assert.deepEqual(mentionSuggestions("@MA", members).map((m) => m.id), ["b3"]);
  // Only while the @ word is the one being typed.
  assert.deepEqual(mentionSuggestions("@Viajes hola", members), []);
  assert.deepEqual(mentionSuggestions("ana@example", members), []);
  assert.deepEqual(mentionSuggestions("hola", members), []);
});

test("HM-BOT-05: picking a suggestion writes the whole name after the @", () => {
  assert.equal(applyMention("hola @mu", "Música"), "hola @Música ");
  assert.equal(applyMention("@", "Viajes"), "@Viajes ");
});

test("HM-BOT-05: code's lines, worded with the members' names; a line about a bot that is gone has none", () => {
  assert.deepEqual(lineCopy({ line: "askedInChat", botIds: ["b1"] }, nameOf), { key: "HM-BOT-05.askedInChat", vars: { name: "Viajes" } });
  assert.deepEqual(lineCopy({ line: "noteInChat", botIds: ["b2"] }, nameOf), { key: "HM-BOT-05.noteInChat", vars: { name: "Música" } });
  assert.deepEqual(lineCopy({ line: "notAsked", botIds: ["b2", "b3"] }, nameOf), { key: "HM-BOT-05.notAsked", vars: { names: "Música, Mascotas" } });
  assert.deepEqual(lineCopy({ line: "nameOne", botIds: [] }, nameOf), { key: "HM-BOT-05.nameOne", vars: {} });
  assert.deepEqual(lineCopy({ line: "failed", botIds: ["b1"] }, nameOf), { key: "HM-BOT-05.failed", vars: { name: "Viajes" } });
  assert.equal(lineCopy({ line: "askedInChat", botIds: ["zz"] }, nameOf), undefined);
});

test("HM-BOT-01: a group's row says who wrote last; the picker creates with 2 to 6", () => {
  assert.deepEqual(groupRowLine({ who: "user", text: "hola" }, nameOf), { key: "HM-BOT-01.you", vars: { text: "hola" } });
  assert.deepEqual(groupRowLine({ who: "bot", botId: "b1", text: "Listo" }, nameOf), { key: "HM-BOT-05.said", vars: { name: "Viajes", text: "Listo" } });
  assert.deepEqual(groupRowLine(undefined, nameOf), { key: "HM-BOT-01.empty" });
  assert.deepEqual([1, 2, 6, 7].map(canCreate), [false, true, true, false]);
});

test("HM-BOT-05: deleting goes back only once the group is gone; a busy group stays and says so", () => {
  assert.deepEqual(afterRemove(true), { kind: "back" });
  assert.deepEqual(afterRemove(false), { kind: "stay", key: "HM-BOT-05.deleteBusy" });
});
