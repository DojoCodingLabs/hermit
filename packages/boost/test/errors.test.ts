import { readFileSync } from "node:fs";
import { outcomeCopyKey } from "@hermit/core";
import { describe, expect, test } from "vitest";
import { BOOST_CODES, BoostError, boostNotice, type BoostCode } from "../src/errors.ts";
import { codeOfWire, WIRE_ERRORS, type WireErrorCode } from "../src/wire.ts";

const UPDATE_CODES: readonly BoostCode[] = ["version_mismatch", "model_mismatch", "profile_mismatch"];

describe("BoostError codes", () => {
  test("every code round-trips through the error, with its name and a message starting with the code", () => {
    for (const code of BOOST_CODES) {
      const err = new BoostError(code);
      expect(err).toBeInstanceOf(Error);
      expect(err.code).toBe(code);
      expect(err.name).toBe("BoostError");
      expect(err.message.startsWith(`${code}: `)).toBe(true);
    }
  });

  test("the outcome is stopped only for stopped, and boost_unavailable for every other code", () => {
    for (const code of BOOST_CODES) expect(new BoostError(code).outcome).toBe(code === "stopped" ? "stopped" : "boost_unavailable");
  });

  test("update is true for exactly the three mismatch codes", () => {
    for (const code of BOOST_CODES) expect(new BoostError(code).update).toBe(UPDATE_CODES.includes(code));
  });
});

describe("boostNotice", () => {
  test("an update code asks to update Hermit Boost, stopped retries, and every other code runs on the phone", () => {
    for (const code of BOOST_CODES) {
      const notice = boostNotice(new BoostError(code));
      if (UPDATE_CODES.includes(code)) {
        expect(notice).toEqual({ text: "common.boost.updateNeeded", action: "common.boost.update" });
      } else if (code === "stopped") {
        expect(notice).toEqual({ text: outcomeCopyKey("stopped"), action: "common.retry" });
      } else {
        expect(notice).toEqual({ text: outcomeCopyKey("boost_unavailable"), action: "common.boost.runOnPhone" });
      }
    }
  });

  test("every key boostNotice can return exists in both locales", () => {
    const keys = new Set<string>();
    for (const code of BOOST_CODES) {
      const notice = boostNotice(new BoostError(code));
      keys.add(notice.text);
      keys.add(notice.action);
    }
    for (const locale of ["en", "es-419"] as const) {
      const copy = JSON.parse(readFileSync(new URL(`../../copy/locales/${locale}.json`, import.meta.url), "utf8")) as Record<string, string>;
      for (const key of keys) expect(copy[key], `${locale} has ${key}`).toBeTypeOf("string");
    }
  });
});

describe("codeOfWire", () => {
  test("cancelled is stopped, and every other wire code gives itself", () => {
    expect(codeOfWire("cancelled")).toBe("stopped");
    for (const code of WIRE_ERRORS) {
      if (code !== "cancelled") expect(codeOfWire(code)).toBe(code);
    }
  });

  test("a code that is not a Boost code gives protocol", () => {
    expect(codeOfWire("made_up" as unknown as WireErrorCode)).toBe("protocol");
  });
});
