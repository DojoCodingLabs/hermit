// #220: the small mail helpers called by name: the RFC 5322 date, base64, the forward text and batched runs. Tests only.
import { describe, expect, test } from "vitest";
import { inBatches } from "../src/http.ts";
import { bytesToBase64, forwardText, mailDate } from "../src/mime.ts";
import { base64ToBytes } from "../src/text.ts";

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

describe("mailDate (#220)", () => {
  test("a fixed instant gives the RFC 5322 date in UTC", () => {
    expect(mailDate(Date.UTC(2026, 10, 14, 15, 0, 0))).toBe("Sat, 14 Nov 2026 15:00:00 +0000");
  });

  test("a single digit day, hour, minute and second are zero padded", () => {
    expect(mailDate(Date.UTC(2026, 0, 5, 4, 3, 2))).toBe("Mon, 05 Jan 2026 04:03:02 +0000");
  });
});

describe("bytesToBase64 (#220)", () => {
  test("inputs of 0, 1, 2 and 3 bytes give the right padding", () => {
    expect(bytesToBase64(new Uint8Array([]))).toBe("");
    expect(bytesToBase64(new Uint8Array([0x66]))).toBe("Zg==");
    expect(bytesToBase64(new Uint8Array([0x66, 0x6f]))).toBe("Zm8=");
    expect(bytesToBase64(new Uint8Array([0x66, 0x6f, 0x6f]))).toBe("Zm9v");
  });

  test("with url the result uses minus and underscore and has no padding", () => {
    const bytes = new Uint8Array([0xfb, 0xff, 0xfe]);
    expect(bytesToBase64(bytes)).toBe("+//+");
    expect(bytesToBase64(bytes, true)).toBe("-__-");
    expect(bytesToBase64(new Uint8Array([0xfb]), true)).toBe("-w");
    expect(bytesToBase64(new Uint8Array([0xfb]), true)).not.toContain("=");
    expect(bytesToBase64(bytes, true)).not.toContain("+");
    expect(bytesToBase64(bytes, true)).not.toContain("/");
  });

  test("a round trip with base64ToBytes gives the same bytes back", () => {
    for (const bytes of [new Uint8Array([]), new Uint8Array([0x66]), new Uint8Array([0x66, 0x6f, 0x6f]), new Uint8Array([0xfb, 0xff, 0xfe, 0x00, 0x80])]) {
      expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
      expect(base64ToBytes(bytesToBase64(bytes, true))).toEqual(bytes);
    }
  });
});

describe("forwardText (#220)", () => {
  const original = { from: "Ana <ana@example.com>", to: ["luis@example.com"], subject: "Hola", date: "Sat, 14 Nov 2026 15:00:00 +0000", text: "Nos vemos mañana." };

  test("with a note the note comes first and then a blank line", () => {
    const text = forwardText("  Mira esto.  ", original);
    expect(text.startsWith("Mira esto.\n\n---------- Forwarded message ----------")).toBe(true);
  });

  test("with a blank note there is no leading blank line", () => {
    const text = forwardText("   ", original);
    expect(text.startsWith("---------- Forwarded message ----------")).toBe(true);
    expect(text.startsWith("\n")).toBe(false);
  });

  test("a To line appears only when to has addresses", () => {
    expect(forwardText("", original)).toContain("\nTo: luis@example.com\n");
    expect(forwardText("", { ...original, to: [] })).not.toContain("\nTo:");
  });

  test("a line break inside from or subject cannot start a new line", () => {
    const text = forwardText("", { ...original, from: "Ana\nBcc: evil@example.com", subject: "Hola\r\nInjected: si" });
    const lines = text.split("\n");
    expect(lines.some((l) => l.startsWith("Bcc:"))).toBe(false);
    expect(lines.some((l) => l.startsWith("Injected:"))).toBe(false);
    expect(lines.find((l) => l.startsWith("From: "))).toBe("From: Ana Bcc: evil@example.com");
    expect(lines.find((l) => l.startsWith("Subject:"))).toBe("Subject: Hola Injected: si");
  });
});

describe("inBatches (#220)", () => {
  test("results keep the order of the input even when later tasks finish first", async () => {
    const out = await inBatches([1, 2, 3, 4, 5], 5, async (n) => {
      await wait((6 - n) * 10);
      return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50]);
  });

  test("no more than the limit run at once", async () => {
    let active = 0;
    let peak = 0;
    const out = await inBatches([1, 2, 3, 4, 5, 6, 7, 8], 2, async (n) => {
      active++;
      peak = Math.max(peak, active);
      await wait(15);
      active--;
      return n;
    });
    expect(out).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(peak).toBeLessThanOrEqual(2);
    expect(peak).toBe(2);
  });

  test("an empty list gives an empty list without calling the task", async () => {
    let calls = 0;
    const out = await inBatches([], 3, async (n: number) => {
      calls++;
      return n;
    });
    expect(out).toEqual([]);
    expect(calls).toBe(0);
  });
});
