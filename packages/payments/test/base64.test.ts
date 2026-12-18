import { describe, expect, test } from "vitest";
import { base64ToBytes, bytesToBase64 } from "../src/base64.ts";
import { X402Error } from "../src/errors.ts";

describe("base64", () => {
  test.each([
    ["", ""], ["f", "Zg=="], ["fo", "Zm8="], ["foo", "Zm9v"],
    ["foob", "Zm9vYg=="], ["fooba", "Zm9vYmE="], ["foobar", "Zm9vYmFy"],
  ])("encodes and decodes the RFC 4648 vector for %j", (text, encoded) => {
    const bytes = new TextEncoder().encode(text);
    expect(bytesToBase64(bytes)).toBe(encoded);
    expect(base64ToBytes(encoded)).toEqual(bytes);
  });

  test.each([1, 2, 3, 256])("round trips %i bytes", (length) => {
    const bytes = Uint8Array.from({ length }, (_, i) => i);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });

  test("accepts the standard and URL-safe alphabets", () => {
    const bytes = Uint8Array.of(0xfb, 0xff);
    expect(bytesToBase64(bytes)).toBe("+/8=");
    expect(base64ToBytes("+/8=")).toEqual(bytes);
    expect(base64ToBytes("-_8")).toEqual(bytes);
  });

  test("accepts omitted padding and surrounding whitespace", () => {
    expect(base64ToBytes("  Zg  ")).toEqual(Uint8Array.of(0x66));
  });

  test("currently ignores nonzero trailing bits", () => {
    expect(base64ToBytes("Zh==")).toEqual(Uint8Array.of(0x66));
  });

  test.each(["Z", "Zm9vY", "Zm9v!", "Zg==Zg=="])("rejects malformed input %j", (input) => {
    expect(() => base64ToBytes(input)).toThrow(X402Error);
    expect(() => base64ToBytes(input)).toThrow(expect.objectContaining({ code: "malformed" }));
  });
});
