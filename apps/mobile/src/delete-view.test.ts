// HM-SET-03 (#212): the erase screen's list and notes on each OS. The WhatsApp capture line and the Android
// permissions note only apply where capture exists, which is Android; iOS has no capture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eraseLines } from "./delete-view.ts";

test("on Android the list keeps every line and the permissions note shows", () => {
  const lines = eraseLines("android");
  assert.deepEqual(lines.list, ["listData", "listMessages", "listKeys", "listCache", "listModel"]);
  assert.equal(lines.permissionsStay, true);
});

test("on iOS the list leaves out the captured messages line and the permissions note is gone", () => {
  const lines = eraseLines("ios");
  assert.deepEqual(lines.list, ["listData", "listKeys", "listCache", "listModel"]);
  assert.equal(lines.permissionsStay, false);
});

test("only Android gets the Android lines", () => {
  for (const os of ["web", "macos", "windows"]) {
    const lines = eraseLines(os);
    assert.ok(!lines.list.includes("listMessages"), os);
    assert.equal(lines.permissionsStay, false, os);
  }
});
