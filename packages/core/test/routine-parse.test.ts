import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  describeRoutine, formatRoutineStatus, nextRun, parseRoutine,
  ROUTINE_BATTERY_FLOOR_MINUTES, ROUTINE_CHARGING_FLOOR_MINUTES, type RoutineRule,
} from "../src/routine-parse.ts";
import { localParts } from "../src/local-time.ts";

function translator(name: "en" | "es-419") {
  const dict: Record<string, string> = JSON.parse(readFileSync(new URL(`../../copy/locales/${name}.json`, import.meta.url), "utf8"));
  return (key: string, vars: Record<string, string | number> = {}): string => {
    const template = dict[key];
    if (template === undefined) throw new Error(`Missing key ${key}`);
    return template.replace(/\{(\w+)\}/g, (_, k: string) => {
      if (!(k in vars)) throw new Error(`Missing var ${k} for ${key}`);
      return String(vars[k]);
    });
  };
}

const NOW = Date.UTC(2026, 8, 1, 14, 0, 0); // 2026-09-01 08:00 America/Mexico_City
const ZONE = "America/Mexico_City";

describe("parseRoutine (#83, #96)", () => {
  test("parses all Spanish (es-419) decision examples, including voseo", () => {
    const cases: Array<[string, RoutineRule]> = [
      ["revisa los precios cada hora", { kind: "every_minutes", minutes: 60 }],
      ["cada 2 horas", { kind: "every_minutes", minutes: 120 }],
      ["cada 30 minutos", { kind: "every_minutes", minutes: 30 }],
      ["cada 5 minutos", { kind: "every_minutes", minutes: 5 }],
      ["todos los días a las 8", { kind: "daily", hour: 8, minute: 0 }],
      ["todos los días a las 7:30 de la noche", { kind: "daily", hour: 19, minute: 30 }],
      ["cada mañana", { kind: "daily", hour: 8, minute: 0 }],
      ["revisa mi bandeja cada mañana", { kind: "daily", hour: 8, minute: 0 }],
      ["todas las noches", { kind: "daily", hour: 20, minute: 0 }],
      ["de lunes a viernes a las 9", { kind: "weekly", days: [1, 2, 3, 4, 5], hour: 9, minute: 0 }],
      ["entre semana al mediodía", { kind: "weekly", days: [1, 2, 3, 4, 5], hour: 12, minute: 0 }],
      ["los fines de semana a las 10", { kind: "weekly", days: [0, 6], hour: 10, minute: 0 }],
      ["cada viernes", { kind: "weekly", days: [5], hour: 8, minute: 0 }],
      ["los lunes y jueves en la tarde", { kind: "weekly", days: [1, 4], hour: 15, minute: 0 }],
      ["fijate cada hora", { kind: "every_minutes", minutes: 60 }],
    ];
    for (const [words, expected] of cases) {
      expect(parseRoutine(words, { now: NOW, timeZone: ZONE }), words).toEqual({ ok: true, rule: expected });
    }
  });

  test("parses all English decision examples", () => {
    const cases: Array<[string, RoutineRule]> = [
      ["check prices every hour", { kind: "every_minutes", minutes: 60 }],
      ["every 3 hours", { kind: "every_minutes", minutes: 180 }],
      ["every 15 minutes", { kind: "every_minutes", minutes: 15 }],
      ["every day at 8", { kind: "daily", hour: 8, minute: 0 }],
      ["daily at 6pm", { kind: "daily", hour: 18, minute: 0 }],
      ["every morning", { kind: "daily", hour: 8, minute: 0 }],
      ["every night", { kind: "daily", hour: 20, minute: 0 }],
      ["weekdays at 9", { kind: "weekly", days: [1, 2, 3, 4, 5], hour: 9, minute: 0 }],
      ["on weekends at 10am", { kind: "weekly", days: [0, 6], hour: 10, minute: 0 }],
      ["every Friday, summarize my week", { kind: "weekly", days: [5], hour: 8, minute: 0 }],
      ["on Mondays and Thursdays in the afternoon", { kind: "weekly", days: [1, 4], hour: 15, minute: 0 }],
      ["every day at noon", { kind: "daily", hour: 12, minute: 0 }],
    ];
    for (const [words, expected] of cases) {
      expect(parseRoutine(words, { now: NOW, timeZone: ZONE }), words).toEqual({ ok: true, rule: expected });
    }
  });

  test("refuses out-of-scope schedules and one-off dates with explicit failure codes", () => {
    const cases: Array<[string, string]> = [
      ["", "empty"],
      ["0 * * * *", "cron_not_supported"],
      ["*/15 * * * *", "cron_not_supported"],
      ["el 15 de marzo", "out_of_scope_calendar_date"],
      ["on March 15", "out_of_scope_calendar_date"],
      ["cada año", "out_of_scope_calendar_date"],
      ["every other week", "out_of_scope_multiweek_or_month"],
      ["cada dos semanas", "out_of_scope_multiweek_or_month"],
      ["cada mes", "out_of_scope_multiweek_or_month"],
      ["every 0 minutes", "bad_interval"],
      ["todos los días a las 25", "bad_time"],
      ["revisa mis correos", "unrecognized_schedule"],
      ["mañana a las 9", "unrecognized_schedule"],
    ];
    for (const [words, code] of cases) {
      expect(parseRoutine(words, { now: NOW, timeZone: ZONE }), words).toEqual({ ok: false, code });
    }
  });
});

describe("parseRoutine review fixes (#176)", () => {
  test("a bare hour with an evening or afternoon part of the day is read as PM, in both languages", () => {
    const cases: Array<[string, RoutineRule]> = [
      ["todas las noches a las 9", { kind: "daily", hour: 21, minute: 0 }],
      ["cada noche a las 10:30", { kind: "daily", hour: 22, minute: 30 }],
      ["todas las tardes a las 4", { kind: "daily", hour: 16, minute: 0 }],
      ["los lunes y jueves en la tarde a las 3", { kind: "weekly", days: [1, 4], hour: 15, minute: 0 }],
      ["every night at 9", { kind: "daily", hour: 21, minute: 0 }],
      ["every evening at 7", { kind: "daily", hour: 19, minute: 0 }],
      ["every afternoon at 2:15", { kind: "daily", hour: 14, minute: 15 }],
      ["on Mondays in the afternoon at 3", { kind: "weekly", days: [1], hour: 15, minute: 0 }],
      // An explicit marker, or an hour already past noon, is kept as written.
      ["todas las noches a las 21", { kind: "daily", hour: 21, minute: 0 }],
      ["every night at 12am", { kind: "daily", hour: 0, minute: 0 }],
      ["cada mañana a las 7", { kind: "daily", hour: 7, minute: 0 }],
      ["every morning at 7", { kind: "daily", hour: 7, minute: 0 }],
    ];
    for (const [words, expected] of cases) {
      expect(parseRoutine(words, { now: NOW, timeZone: ZONE }), words).toEqual({ ok: true, rule: expected });
    }
  });

  test("schedule words the rule can't hold return a code instead of a guess", () => {
    const cases = [
      "cada 2 horas los lunes",
      "every 2 hours on Mondays",
      "cada hora entre semana",
      "every hour from 9 to 5",
      "cada hora de 9 a 17",
      "cada 30 minutos entre las 8 y las 12",
      "every 15 minutes at night",
      "cada hora a las 9",
      "todos los días a las 9 y a las 18",
      "every day at 9 and at 6pm",
      "every day at noon and at 6pm",
      "los lunes a las 8 y a las 20",
    ];
    for (const words of cases) {
      expect(parseRoutine(words, { now: NOW, timeZone: ZONE }), words).toEqual({ ok: false, code: "unsupported_combination" });
    }
  });

  test("a singular English day is a one off, not a weekly routine", () => {
    for (const words of ["on Monday at 9", "remind me on Friday", "on Monday and Thursday at 9", "Friday at 5pm"]) {
      expect(parseRoutine(words, { now: NOW, timeZone: ZONE }), words).toEqual({ ok: false, code: "unrecognized_schedule" });
    }
    const recurring: Array<[string, RoutineRule]> = [
      ["every Friday", { kind: "weekly", days: [5], hour: 8, minute: 0 }],
      ["each Monday at 9", { kind: "weekly", days: [1], hour: 9, minute: 0 }],
      ["on Mondays", { kind: "weekly", days: [1], hour: 8, minute: 0 }],
      ["Tuesdays and Thursdays at 10am", { kind: "weekly", days: [2, 4], hour: 10, minute: 0 }],
      ["every Monday and Thursday at 9", { kind: "weekly", days: [1, 4], hour: 9, minute: 0 }],
    ];
    for (const [words, expected] of recurring) {
      expect(parseRoutine(words, { now: NOW, timeZone: ZONE }), words).toEqual({ ok: true, rule: expected });
    }
  });
});

describe("a time or day inside the step stays in the step (#202)", () => {
  test("the schedule is read from the schedule words, never from a time or day the step's action names", () => {
    const cases: Array<[string, RoutineRule]> = [
      ["every morning at 8, put the cheapest flight to Lima in my calendar for Friday at 10", { kind: "daily", hour: 8, minute: 0 }],
      ["every morning at 7, put the cheapest flight to Lima in my calendar for Friday", { kind: "daily", hour: 7, minute: 0 }],
      ["cada mañana a las 7, pon el vuelo más barato a Lima en mi calendario para el viernes a las 10", { kind: "daily", hour: 7, minute: 0 }],
      ["cada lunes, a las 10 llama a Ana", { kind: "weekly", days: [1], hour: 8, minute: 0 }],
      ["cada lunes a las 8 llama a Ana", { kind: "weekly", days: [1], hour: 8, minute: 0 }],
      ["cada lunes recuérdame que a las 10 llame a Ana", { kind: "weekly", days: [1], hour: 8, minute: 0 }],
      ["every Friday, book a table for Saturday at 9pm", { kind: "weekly", days: [5], hour: 8, minute: 0 }],
      ["revisa los precios cada hora y anótalos en la nota de las 9", { kind: "every_minutes", minutes: 60 }],
      // Schedule words after a comma still count when the whole clause is schedule.
      ["cada lunes, a las 10", { kind: "weekly", days: [1], hour: 10, minute: 0 }],
      ["a las 9 todos los días, revisa mi bandeja", { kind: "daily", hour: 9, minute: 0 }],
    ];
    for (const [words, expected] of cases) {
      expect(parseRoutine(words, { now: NOW, timeZone: ZONE }), words).toEqual({ ok: true, rule: expected });
    }
  });
});

describe("nextRun floors and DST", () => {
  test("never schedules interval rules closer than 60m on battery or 15m while charging", () => {
    const fiveMin: RoutineRule = { kind: "every_minutes", minutes: 5 };
    const thirtyMin: RoutineRule = { kind: "every_minutes", minutes: 30 };

    expect(nextRun(fiveMin, NOW, { timeZone: ZONE, charging: false })).toBe(NOW + ROUTINE_BATTERY_FLOOR_MINUTES * 60_000);
    expect(nextRun(fiveMin, NOW, { timeZone: ZONE, charging: true })).toBe(NOW + ROUTINE_CHARGING_FLOOR_MINUTES * 60_000);
    expect(nextRun(thirtyMin, NOW, { timeZone: ZONE, charging: false })).toBe(NOW + ROUTINE_BATTERY_FLOOR_MINUTES * 60_000);
    expect(nextRun(thirtyMin, NOW, { timeZone: ZONE, charging: true })).toBe(NOW + 30 * 60_000);
  });

  test("handles America/Santiago DST spring-forward skipped hour at the next valid minute", () => {
    const tz = "America/Santiago";
    // In America/Santiago, 2026-09-06 00:00 CLT (UTC-4) jumps straight to 01:00 CLST (UTC-3) at 04:00Z.
    const rule: RoutineRule = { kind: "daily", hour: 0, minute: 30 };
    const beforeJump = Date.UTC(2026, 8, 6, 3, 30, 0); // 2026-09-05 23:30 CLT
    const next = nextRun(rule, beforeJump, { timeZone: tz, charging: false });
    expect(localParts(next, tz)).toMatchObject({ y: 2026, m: 9, d: 6, hh: 1, mm: 0 });
    expect(next).toBe(Date.UTC(2026, 8, 6, 4, 0, 0));

    // Once that 01:00 run has passed, the next run returns to 00:30 the following day.
    const afterJump = nextRun(rule, next, { timeZone: tz, charging: false });
    expect(localParts(afterJump, tz)).toMatchObject({ y: 2026, m: 9, d: 7, hh: 0, mm: 30 });
  });

  test("handles DST fall-back repeated hour once per local day", () => {
    const tz = "America/New_York";
    // In America/New_York, 2026-11-01 01:00-01:59 occurs twice: EDT (UTC-4) then EST (UTC-5).
    const rule: RoutineRule = { kind: "daily", hour: 1, minute: 30 };
    const beforeFirst = Date.UTC(2026, 10, 1, 5, 0, 0); // 01:00 EDT
    const first = nextRun(rule, beforeFirst, { timeZone: tz, charging: false });
    expect(first).toBe(Date.UTC(2026, 10, 1, 5, 30, 0)); // 01:30 EDT

    // Asking at 01:45 EDT (05:45Z, still before the repeated 01:30 EST at 06:30Z) must NOT fire twice on Nov 1.
    const betweenRepeated = Date.UTC(2026, 10, 1, 5, 45, 0);
    const next = nextRun(rule, betweenRepeated, { timeZone: tz, charging: false });
    expect(localParts(next, tz)).toMatchObject({ y: 2026, m: 11, d: 2, hh: 1, mm: 30 });
  });

  test("schedules weekly rules across matching weekdays and month bounds", () => {
    const rule: RoutineRule = { kind: "weekly", days: [1, 4], hour: 15, minute: 0 };
    // NOW is Tue 2026-09-01 08:00 -> next matching day is Thu 2026-09-03 15:00.
    const next = nextRun(rule, NOW, { timeZone: ZONE, charging: false });
    expect(localParts(next, ZONE)).toMatchObject({ y: 2026, m: 9, d: 3, dow: 4, hh: 15, mm: 0 });
  });
});

describe("describeRoutine and status copy", () => {
  test("renders rules, floored intervals, and status lines in es-419 and en", () => {
    const tEs = translator("es-419");
    const tEn = translator("en");

    expect(describeRoutine({ kind: "every_minutes", minutes: 60 }, tEs)).toBe("Cada hora");
    expect(describeRoutine({ kind: "every_minutes", minutes: 60 }, tEn)).toBe("Every hour");
    expect(describeRoutine({ kind: "every_minutes", minutes: 120 }, tEs)).toBe("Cada 2 horas");
    expect(describeRoutine({ kind: "every_minutes", minutes: 120 }, tEn)).toBe("Every 2 hours");
    expect(describeRoutine({ kind: "every_minutes", minutes: 5 }, tEs)).toBe("Cada 15 min cargando, cada hora con batería");
    expect(describeRoutine({ kind: "every_minutes", minutes: 5 }, tEn)).toBe("Every 15 min while charging, every hour on battery");
    expect(describeRoutine({ kind: "every_minutes", minutes: 30 }, tEs)).toBe("Cada 30 min cargando, cada hora con batería");
    expect(describeRoutine({ kind: "daily", hour: 8, minute: 0 }, tEs)).toBe("Todos los días a las 8:00");
    expect(describeRoutine({ kind: "weekly", days: [1, 2, 3, 4, 5], hour: 9, minute: 0 }, tEs)).toBe("De lunes a viernes a las 9:00");
    expect(describeRoutine({ kind: "weekly", days: [1, 2, 3, 4, 5], hour: 9, minute: 0 }, tEn)).toBe("Weekdays at 9:00 AM");
    expect(describeRoutine({ kind: "weekly", days: [0, 6], hour: 10, minute: 0 }, tEs)).toBe("Los fines de semana a las 10:00");
    expect(describeRoutine({ kind: "weekly", days: [0, 6], hour: 10, minute: 0 }, tEn)).toBe("Weekends at 10:00 AM");
    expect(describeRoutine({ kind: "weekly", days: [1, 4], hour: 15, minute: 0 }, tEs)).toBe("Lunes y jueves a las 15:00");
    expect(describeRoutine({ kind: "weekly", days: [1, 4], hour: 15, minute: 0 }, tEn)).toBe("Mondays and Thursdays at 3:00 PM");
    expect(tEs("HM-BOT-04.routine.clarify")).toContain("cada hora");
    expect(tEn("HM-BOT-04.routine.clarify")).toContain("every hour");

    const nextAt = Date.UTC(2026, 8, 1, 16, 0, 0); // 10:00 local in America/Mexico_City (UTC-6)
    const lastAt = Date.UTC(2026, 8, 1, 15, 2, 0); // 9:02 local
    expect(
      formatRoutineStatus({
        rule: { kind: "every_minutes", minutes: 60 },
        nextAt,
        lastRun: { at: lastAt, changed: false },
        timeZone: ZONE,
        language: "es-419",
        t: tEs,
      }),
    ).toBe("Cada hora · próxima hacia las 10:00 · última 9:02, sin novedades");
    expect(
      formatRoutineStatus({
        rule: { kind: "every_minutes", minutes: 60 },
        nextAt,
        lastRun: { at: lastAt, changed: false },
        timeZone: ZONE,
        language: "en",
        t: tEn,
      }),
    ).toBe("Every hour · next around 10:00 AM · last 9:02 AM, nothing new");
    expect(
      formatRoutineStatus({
        rule: { kind: "every_minutes", minutes: 60 },
        nextAt,
        lastRun: { at: lastAt, changed: false, failedReason: "timeout" },
        timeZone: ZONE,
        language: "es-419",
        t: tEs,
      }),
    ).toBe("Cada hora · próxima hacia las 10:00 · última 9:02, falló: timeout");
  });
});
