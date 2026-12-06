import { describe, expect, test } from "vitest";
import { describeNow, describeNowForModel, formatLocalTime, parseDateTime, TimeError, zoneOffsetMinutes } from "../src/time.ts";

describe("time (CT-02)", () => {
  test("reads wall-clock time in the phone's zone", () => {
    // Costa Rica is UTC-6 all year.
    expect(parseDateTime("2026-11-12T21:00", "America/Costa_Rica")).toBe(Date.UTC(2026, 10, 13, 3, 0));
  });

  test("an explicit offset or Z wins over the zone", () => {
    expect(parseDateTime("2026-11-12T21:00:00Z", "America/Costa_Rica")).toBe(Date.UTC(2026, 10, 12, 21, 0));
    expect(parseDateTime("2026-11-12T21:00-05:00", "America/Costa_Rica")).toBe(Date.UTC(2026, 10, 13, 2, 0));
  });

  test("handles daylight saving time", () => {
    // New York: EDT (UTC-4) in July, EST (UTC-5) in January.
    expect(parseDateTime("2026-07-01T09:00", "America/New_York")).toBe(Date.UTC(2026, 6, 1, 13, 0));
    expect(parseDateTime("2026-01-15T09:00", "America/New_York")).toBe(Date.UTC(2026, 0, 15, 14, 0));
    expect(zoneOffsetMinutes(Date.UTC(2026, 6, 1), "America/New_York")).toBe(-240);
  });

  test("refuses dates that don't exist or aren't ISO", () => {
    for (const bad of ["2026-02-30T10:00", "tomorrow at 9", "2026-11-12 21:00", "2026-11-12T25:00"]) {
      expect(() => parseDateTime(bad, "UTC"), bad).toThrow(TimeError);
    }
  });

  test("tells the model the local time with its offset and weekday", () => {
    expect(describeNow(Date.UTC(2026, 10, 12, 0, 20), "America/Costa_Rica")).toBe("2026-11-11T18:20:00-06:00 (Wednesday)");
    // The model's clock line has no ISO-with-offset string to copy, and crosses midnight correctly.
    expect(describeNowForModel(Date.UTC(2026, 10, 12, 0, 20), "America/Costa_Rica")).toBe("Wednesday, November 11, 2026, 18:20 local time (today is 2026-11-11; tomorrow is Thursday 2026-11-12; then Friday 2026-11-13, Saturday 2026-11-14, Sunday 2026-11-15, Monday 2026-11-16, Tuesday 2026-11-17, Wednesday 2026-11-18)");
    expect(describeNowForModel(Date.UTC(2026, 10, 12, 5, 59), "America/Costa_Rica")).toContain("23:59 local time (today is 2026-11-11");
  });

  test("tracks offset transitions around 2026 clock changes in North and South America", () => {
    // New York spring forward on March 8, 2026: 01:59 EST (-5) -> 03:01 EDT (-4)
    expect(zoneOffsetMinutes(Date.UTC(2026, 2, 8, 6, 59), "America/New_York")).toBe(-300);
    expect(zoneOffsetMinutes(Date.UTC(2026, 2, 8, 7, 1), "America/New_York")).toBe(-240);

    // New York fall back on November 1, 2026: 01:59 EDT (-4) -> 01:01 EST (-5)
    expect(zoneOffsetMinutes(Date.UTC(2026, 10, 1, 5, 59), "America/New_York")).toBe(-240);
    expect(zoneOffsetMinutes(Date.UTC(2026, 10, 1, 6, 1), "America/New_York")).toBe(-300);

    // Santiago fall back on April 5, 2026 UTC: April 4 23:59 CLT (-3) -> April 4 23:01 CLT (-4)
    expect(zoneOffsetMinutes(Date.UTC(2026, 3, 5, 2, 59), "America/Santiago")).toBe(-180);
    expect(zoneOffsetMinutes(Date.UTC(2026, 3, 5, 3, 1), "America/Santiago")).toBe(-240);

    // Santiago spring forward on September 6, 2026 UTC: September 5 23:59 CLT (-4) -> September 6 01:01 CLT (-3)
    expect(zoneOffsetMinutes(Date.UTC(2026, 8, 6, 3, 59), "America/Santiago")).toBe(-240);
    expect(zoneOffsetMinutes(Date.UTC(2026, 8, 6, 4, 1), "America/Santiago")).toBe(-180);
  });

  test("handles fixed offsets and half-hour time zones year round", () => {
    // Costa Rica stays UTC-6 (-360) all year; India stays UTC+5:30 (+330) all year.
    expect(zoneOffsetMinutes(Date.UTC(2026, 0, 15, 12, 0), "America/Costa_Rica")).toBe(-360);
    expect(zoneOffsetMinutes(Date.UTC(2026, 6, 15, 12, 0), "America/Costa_Rica")).toBe(-360);
    expect(zoneOffsetMinutes(Date.UTC(2026, 0, 15, 12, 0), "Asia/Kolkata")).toBe(330);
    expect(zoneOffsetMinutes(Date.UTC(2026, 6, 15, 12, 0), "Asia/Kolkata")).toBe(330);
  });

  test("formats local time consistently per locale and differs across zones", () => {
    // 2026-07-01T13:00:00Z is Wed Jul 1 09:00 in America/New_York and Wed Jul 1 07:00 in America/Costa_Rica.
    const instant = Date.UTC(2026, 6, 1, 13, 0);
    const opts: Intl.DateTimeFormatOptions = {
      timeZone: "America/New_York",
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
      month: "short",
      day: "numeric",
    };

    expect(formatLocalTime(instant, "en", "America/New_York")).toBe(
      new Intl.DateTimeFormat("en", opts).format(new Date(instant)),
    );
    expect(formatLocalTime(instant, "es-419", "America/New_York")).toBe(
      new Intl.DateTimeFormat("es-419", opts).format(new Date(instant)),
    );

    expect(formatLocalTime(instant, "en", "America/New_York")).not.toBe(
      formatLocalTime(instant, "en", "America/Costa_Rica"),
    );
  });
});
