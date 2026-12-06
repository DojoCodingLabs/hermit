import { describe, expect, test } from "vitest";
import {
  blockers, briefingDate, briefingTime, DEFAULT_NIGHT_SETTINGS, inWindow, localMinutes, nextWindowStart, parseNightSettings, UNKNOWN_DEVICE, validateNightSettings,
  type DeviceState, type NightSettings,
} from "../src/index.ts";

const TZ = "America/Costa_Rica"; // UTC-6, no DST
/** 2026-11-14 at hh:mm in Costa Rica. */
const at = (hh: number, mm = 0, day = 14) => Date.UTC(2026, 10, day, hh + 6, mm);
const settings = (over: Partial<NightSettings> = {}): NightSettings => ({ ...DEFAULT_NIGHT_SETTINGS, enabled: true, ...over });
const ok: DeviceState = { charging: true, batteryPercent: 80, thermalStatus: 0, screenOn: false, network: "wifi" };

describe("night shift settings (HM-NIGHT-01, US-NIGHT-01)", () => {
  test("off by default, email off by default, the briefing after the window", () => {
    expect(DEFAULT_NIGHT_SETTINGS.enabled).toBe(false);
    expect(DEFAULT_NIGHT_SETTINGS.jobs).not.toContain("mail");
    expect(validateNightSettings(DEFAULT_NIGHT_SETTINGS)).toEqual([]);
  });

  test("a broken or foreign value reads back as the defaults (off), never as a half setting", () => {
    expect(parseNightSettings(undefined)).toEqual(DEFAULT_NIGHT_SETTINGS);
    expect(parseNightSettings("{not json")).toEqual(DEFAULT_NIGHT_SETTINGS);
    expect(parseNightSettings(JSON.stringify({ enabled: true, window: { start: "25:00", end: "06:00" }, jobs: ["agenda"], briefingAt: "07:00" }))).toEqual(DEFAULT_NIGHT_SETTINGS);
    expect(parseNightSettings(JSON.stringify({ ...DEFAULT_NIGHT_SETTINGS, enabled: true, jobs: ["agenda", "wallet"] }))).toEqual(DEFAULT_NIGHT_SETTINGS);
    const good = settings({ jobs: ["agenda", "mail"] });
    expect(parseNightSettings(JSON.stringify(good))).toEqual(good);
  });

  test("problems: bad times, an empty window, a briefing inside the window, no jobs", () => {
    expect(validateNightSettings(settings({ window: { start: "7:00", end: "06:00" } }))).toContain("bad_time");
    expect(validateNightSettings(settings({ window: { start: "02:00", end: "02:00" } }))).toContain("empty_window");
    expect(validateNightSettings(settings({ window: { start: "01:00", end: "06:00" }, briefingAt: "03:00" }))).toContain("briefing_in_window");
    expect(validateNightSettings(settings({ jobs: [] }))).toContain("no_jobs");
  });

  test("the window may cross midnight", () => {
    const w = { start: "23:00", end: "05:00" };
    expect(inWindow(at(23, 30), TZ, w)).toBe(true);
    expect(inWindow(at(2), TZ, w)).toBe(true);
    expect(inWindow(at(5), TZ, w)).toBe(false);
    expect(inWindow(at(12), TZ, w)).toBe(false);
    expect(inWindow(at(3), TZ, { start: "01:00", end: "06:00" })).toBe(true);
    expect(inWindow(at(0, 59), TZ, { start: "01:00", end: "06:00" })).toBe(false);
  });

  test("the briefing belongs to the morning the window ends on, and is announced at the chosen time", () => {
    const w = { start: "23:00", end: "05:00" };
    expect(briefingDate(at(23, 30, 13), TZ, w)).toBe("2026-11-14");
    expect(briefingDate(at(2), TZ, w)).toBe("2026-11-14");
    expect(briefingTime("2026-11-14", "07:00", TZ)).toBe(at(7));
    expect(nextWindowStart(at(12), TZ, w)).toBe(at(23));
    expect(nextWindowStart(at(2), TZ, w)).toBe(at(23));
  });
});

describe("the window and the briefing on the nights the clock changes (#222)", () => {
  const w = { start: "23:00", end: "05:00" };
  const NY = "America/New_York";
  const SANTIAGO = "America/Santiago";

  test("New York in spring: inWindow at local 01:30 and 03:30 on March 8, and not at 05:30", () => {
    // 2026-03-08T06:30Z is local 01:30 EST; the clock jumps 02:00 to 03:00 at 07:00Z.
    expect(inWindow(Date.UTC(2026, 2, 8, 6, 30), NY, w)).toBe(true);
    // 2026-03-08T07:30Z is local 03:30 EDT.
    expect(inWindow(Date.UTC(2026, 2, 8, 7, 30), NY, w)).toBe(true);
    // 2026-03-08T09:30Z is local 05:30 EDT, past the window end.
    expect(inWindow(Date.UTC(2026, 2, 8, 9, 30), NY, w)).toBe(false);
  });

  test("New York in autumn: inWindow at local 01:30 and 03:30 on November 1, and not at 05:30", () => {
    // 2026-11-01T05:30Z is local 01:30 EDT; the clock falls back 02:00 to 01:00 at 06:00Z.
    expect(inWindow(Date.UTC(2026, 10, 1, 5, 30), NY, w)).toBe(true);
    // 2026-11-01T06:30Z is local 01:30 EST, the repeated hour.
    expect(inWindow(Date.UTC(2026, 10, 1, 6, 30), NY, w)).toBe(true);
    // 2026-11-01T08:30Z is local 03:30 EST.
    expect(inWindow(Date.UTC(2026, 10, 1, 8, 30), NY, w)).toBe(true);
    // 2026-11-01T10:30Z is local 05:30 EST, past the window end.
    expect(inWindow(Date.UTC(2026, 10, 1, 10, 30), NY, w)).toBe(false);
  });

  test("New York: briefingTime gives 07:00 local with each change morning offset", () => {
    expect(briefingTime("2026-03-08", "07:00", NY)).toBe(Date.UTC(2026, 2, 8, 11, 0)); // local 07:00 EDT
    expect(briefingTime("2026-11-01", "07:00", NY)).toBe(Date.UTC(2026, 10, 1, 12, 0)); // local 07:00 EST
  });

  test("New York: nextWindowStart from local noon on a change day gives 23:00 local that evening", () => {
    // 2026-03-08T16:00Z is local noon EDT; that evening 23:00 local is 2026-03-09T03:00Z.
    expect(nextWindowStart(Date.UTC(2026, 2, 8, 16, 0), NY, w)).toBe(Date.UTC(2026, 2, 9, 3, 0));
    // 2026-11-01T17:00Z is local noon EST; that evening 23:00 local is 2026-11-02T04:00Z.
    expect(nextWindowStart(Date.UTC(2026, 10, 1, 17, 0), NY, w)).toBe(Date.UTC(2026, 10, 2, 4, 0));
  });

  test("New York: localMinutes is 90 for both instants that read 01:30 on November 1", () => {
    expect(localMinutes(Date.UTC(2026, 10, 1, 5, 30), NY)).toBe(90); // local 01:30 EDT
    expect(localMinutes(Date.UTC(2026, 10, 1, 6, 30), NY)).toBe(90); // local 01:30 EST
  });

  test("Santiago in autumn: inWindow at local 23:30 and 02:00 on the night of April 4 to 5", () => {
    // 2026-04-05T02:30Z is local 23:30 on April 4 (UTC-3); the clock goes back to 23:00 (UTC-4) at 03:00Z.
    expect(inWindow(Date.UTC(2026, 3, 5, 2, 30), SANTIAGO, w)).toBe(true);
    // 2026-04-05T03:30Z is local 23:30 on April 4 again (UTC-4), the repeated hour.
    expect(inWindow(Date.UTC(2026, 3, 5, 3, 30), SANTIAGO, w)).toBe(true);
    // 2026-04-05T06:00Z is local 02:00 on April 5 (UTC-4).
    expect(inWindow(Date.UTC(2026, 3, 5, 6, 0), SANTIAGO, w)).toBe(true);
  });

  test("Santiago in spring: inWindow at local 23:30 and 02:00 on the night of September 5 to 6", () => {
    // 2026-09-06T03:30Z is local 23:30 on September 5 (UTC-4); the clock jumps 00:00 to 01:00 at 04:00Z.
    expect(inWindow(Date.UTC(2026, 8, 6, 3, 30), SANTIAGO, w)).toBe(true);
    // 2026-09-06T05:00Z is local 02:00 on September 6 (UTC-3).
    expect(inWindow(Date.UTC(2026, 8, 6, 5, 0), SANTIAGO, w)).toBe(true);
  });

  test("Santiago: briefingDate for an instant inside the window is the morning the window ends on", () => {
    // 2026-04-05T03:30Z is local 23:30 on April 4; its night ends the morning of April 5.
    expect(briefingDate(Date.UTC(2026, 3, 5, 3, 30), SANTIAGO, w)).toBe("2026-04-05");
    // 2026-04-05T06:00Z is local 02:00 on April 5.
    expect(briefingDate(Date.UTC(2026, 3, 5, 6, 0), SANTIAGO, w)).toBe("2026-04-05");
    // 2026-09-06T03:30Z is local 23:30 on September 5; its night ends the morning of September 6.
    expect(briefingDate(Date.UTC(2026, 8, 6, 3, 30), SANTIAGO, w)).toBe("2026-09-06");
    // 2026-09-06T05:00Z is local 02:00 on September 6.
    expect(briefingDate(Date.UTC(2026, 8, 6, 5, 0), SANTIAGO, w)).toBe("2026-09-06");
  });

  test("Santiago: briefingTime gives 07:00 local the next morning with that morning offset", () => {
    expect(briefingTime("2026-04-05", "07:00", SANTIAGO)).toBe(Date.UTC(2026, 3, 5, 11, 0)); // local 07:00 (UTC-4)
    expect(briefingTime("2026-09-06", "07:00", SANTIAGO)).toBe(Date.UTC(2026, 8, 6, 10, 0)); // local 07:00 (UTC-3)
  });
});

describe("device guards (FR-NIGHT-01, NFR-04, US-NIGHT-04)", () => {
  test("all clear while charging, cool, above the floor, screen off, on Wi-Fi", () => {
    expect(blockers(ok, { needsNetwork: true })).toEqual([]);
  });

  test("pauses at the moderate thermal status or above, below 30% battery, off the charger, with the screen on", () => {
    expect(blockers({ ...ok, thermalStatus: 1 }, { needsNetwork: false })).toEqual([]);
    expect(blockers({ ...ok, thermalStatus: 2 }, { needsNetwork: false })).toEqual(["hot"]);
    expect(blockers({ ...ok, batteryPercent: 29 }, { needsNetwork: false })).toEqual(["battery_low"]);
    expect(blockers({ ...ok, batteryPercent: 30 }, { needsNetwork: false })).toEqual([]);
    expect(blockers({ ...ok, charging: false }, { needsNetwork: false })).toEqual(["not_charging"]);
    expect(blockers({ ...ok, screenOn: true }, { needsNetwork: false })).toEqual(["screen_on"]);
  });

  test("only jobs that need the network need Wi-Fi", () => {
    expect(blockers({ ...ok, network: "cellular" }, { needsNetwork: false })).toEqual([]);
    expect(blockers({ ...ok, network: "cellular" }, { needsNetwork: true })).toEqual(["no_wifi"]);
    expect(blockers({ ...ok, network: "none" }, { needsNetwork: true })).toEqual(["no_wifi"]);
  });

  test("heat comes first, and a phone that can't be read fails closed", () => {
    expect(blockers({ ...ok, thermalStatus: 4, charging: false }, { needsNetwork: false })[0]).toBe("hot");
    expect(blockers(UNKNOWN_DEVICE, { needsNetwork: false }).length).toBeGreaterThan(0);
    expect(blockers({ ...ok, thermalStatus: Number.NaN }, { needsNetwork: false })).toContain("hot");
    expect(blockers({ ...ok, batteryPercent: Number.NaN }, { needsNetwork: false })).toContain("battery_low");
  });

  test("a manual run (the debug button) skips only the screen check, never heat, battery or the charger", () => {
    expect(blockers({ ...ok, screenOn: true }, { needsNetwork: false, manual: true })).toEqual([]);
    expect(blockers({ ...ok, screenOn: true, thermalStatus: 3 }, { needsNetwork: false, manual: true })).toEqual(["hot"]);
  });
});
