import { localParts, spokenClock, type SpokenLanguage } from "./local-time.ts";
import { zoneOffsetMinutes } from "./time.ts";

/**
 * Pure parser, scheduler, and formatter for bot routines (#83, #96, spec 6.7, Q202).
 * Code decides when a routine runs; the model never picks schedules or times.
 */

export const ROUTINE_CHARGING_FLOOR_MINUTES = 15;
export const ROUTINE_BATTERY_FLOOR_MINUTES = 60;
export const DEFAULT_ROUTINE_HOUR = 8;

export type RoutineRule =
  | { kind: "every_minutes"; minutes: number }
  | { kind: "daily"; hour: number; minute: number }
  /** `days` are sorted unique weekday numbers (`0` = Sunday .. `6` = Saturday). */
  | { kind: "weekly"; days: readonly number[]; hour: number; minute: number };

export type RoutineParseFailureCode =
  | "empty"
  | "cron_not_supported"
  | "out_of_scope_calendar_date"
  | "out_of_scope_multiweek_or_month"
  | "bad_interval"
  | "bad_time"
  /** Schedule words one rule can't hold (an interval with days or hours, or two times): ask instead of guessing. */
  | "unsupported_combination"
  | "unrecognized_schedule";

export type ParseRoutineResult =
  | { ok: true; rule: RoutineRule }
  | { ok: false; code: RoutineParseFailureCode };

export type Translator = (key: string, vars?: Record<string, string | number>) => string;

const WEEKDAY_MAP: Readonly<Record<string, number>> = {
  domingo: 0, domingos: 0, sunday: 0, sundays: 0, sun: 0,
  lunes: 1, monday: 1, mondays: 1, mon: 1,
  martes: 2, tuesday: 2, tuesdays: 2, tue: 2, tues: 2,
  miércoles: 3, miercoles: 3, wednesday: 3, wednesdays: 3, wed: 3,
  jueves: 4, thursday: 4, thursdays: 4, thu: 4, thurs: 4,
  viernes: 5, friday: 5, fridays: 5, fri: 5,
  sábado: 6, sabado: 6, sábados: 6, sabados: 6, saturday: 6, saturdays: 6, sat: 6,
};

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const WEEKDAY_KEYS = Object.keys(WEEKDAY_MAP).join("|");
const EN_DAY_PLURALS = ["sundays", "mondays", "tuesdays", "wednesdays", "thursdays", "fridays", "saturdays"];
const EN_DAY_SINGULARS = ["sunday", "sun", "monday", "mon", "tuesday", "tue", "tues", "wednesday", "wed", "thursday", "thu", "thurs", "friday", "fri", "saturday", "sat"];
const EN_DAY_KEYS = [...EN_DAY_PLURALS, ...EN_DAY_SINGULARS].join("|");
const ES_DAY_KEYS = Object.keys(WEEKDAY_MAP).filter((k) => !EN_DAY_PLURALS.includes(k) && !EN_DAY_SINGULARS.includes(k)).join("|");
const WORD_NUMBERS: Readonly<Record<string, number>> = {
  una: 1, uno: 1, un: 1, one: 1, dos: 2, two: 2, tres: 3, three: 3, cuatro: 4, four: 4,
  cinco: 5, five: 5, seis: 6, six: 6, diez: 10, ten: 10, quince: 15, fifteen: 15,
  veinte: 20, twenty: 20, treinta: 30, thirty: 30, cuarenta: 40, forty: 40,
};

const CRON_RE = /^\s*(?:[*,\-/\d]+\s+){4}[*,\-/\d]+\s*$/;
const CALENDAR_DATE_RE =
  /(?<![\p{L}])(?:cada\s+a[ñn]o|todos\s+los\s+a[ñn]os|every\s+year|yearly|annually|once\s+a\s+year|\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)|(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+\d{1,2}(?:st|nd|rd|th)?)(?![\p{L}])/iu;
const MULTIWEEK_OR_MONTH_RE =
  /(?<![\p{L}])(?:cada\s+(?:dos|\d+)\s+semanas|todas\s+las\s+semanas\s+alternas|cada\s+quincena|quincenal|every\s+other\s+week|every\s+(?:two|\d+)\s+weeks|biweekly|fortnightly|cada\s+mes|todos\s+los\s+meses|every\s+month|monthly|once\s+a\s+month)(?![\p{L}])/iu;

function parseCountToken(raw: string): number {
  const clean = raw.trim().toLowerCase();
  return WORD_NUMBERS[clean] ?? Number(clean);
}

type TimeOutcome =
  | { kind: "ok"; hour: number; minute: number }
  | { kind: "none" }
  | { kind: "invalid" }
  | { kind: "multiple" };

/** Afternoon, evening or night words: a bare hour from 1 to 11 next to them is PM ("todas las noches a las 9" is 21:00). */
const PM_PART_RE = /(?<![\p{L}])(?:tardes?|noches?|afternoons?|evenings?|nights?)(?![\p{L}])/iu;
const NOON_RE = /(?<![\p{L}])(?:al\s+mediod[ií]a|mediod[ií]a|at\s+noon|noon)(?![\p{L}])/giu;
const MIDNIGHT_RE = /(?<![\p{L}])(?:a\s+la\s+medianoche|medianoche|at\s+midnight|midnight)(?![\p{L}])/giu;
/** Any part of the day, which an interval rule can't hold ("every 15 minutes at night"). */
const PART_OF_DAY_RE = /(?<![\p{L}])(?:ma[ñn]anas?|tardes?|noches?|mornings?|afternoons?|evenings?|nights?)(?![\p{L}])/iu;
/** "from 9 to 5", "de 9 a 17", "entre las 8 y las 12": a window an interval rule can't hold. */
const TIME_WINDOW_RE =
  /(?<![\p{L}])(?:from|between|de|desde|entre)\s+(?:las?\s+)?\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\s+(?:to|and|until|till|a|y|hasta)\s+(?:las?\s+)?\d{1,2}(?![\d])/iu;

function parseClockTime(text: string): TimeOutcome {
  const found: Array<{ hour: number; minute: number }> = [
    ...[...text.matchAll(NOON_RE)].map(() => ({ hour: 12, minute: 0 })),
    ...[...text.matchAll(MIDNIGHT_RE)].map(() => ({ hour: 0, minute: 0 })),
  ];

  const timeRe =
    /(?:(?<![\p{L}])(a\s+las?|at)\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|de\s+la\s+(?:ma[ñn]ana|tarde|noche)|in\s+the\s+(?:morning|afternoon|evening)|at\s+night)?(?![\p{L}\d])/giu;
  for (const m of text.matchAll(timeRe)) {
    const lead = m[1]?.trim().toLowerCase();
    const hRaw = Number(m[2]);
    const minRaw = m[3] ? Number(m[3]) : 0;
    const mod = m[4]?.trim().toLowerCase().replace(/\./g, "");
    if (!lead && !m[3] && !mod) continue;

    const after = text.slice((m.index ?? 0) + m[0].length).trimStart().toLowerCase();
    if (/^(horas?|hours?|hrs?\b|minutos?|minutes?|mins?\b|semanas?|weeks?|mes(?:es)?|months?)/u.test(after)) continue;

    if (minRaw > 59 || hRaw > 23) return { kind: "invalid" };
    let hour = hRaw;
    if (mod) {
      const isPm = mod === "pm" || mod === "de la tarde" || mod === "de la noche" || mod === "in the afternoon" || mod === "in the evening" || mod === "at night";
      const isAm = mod === "am" || mod === "de la mañana" || mod === "de la manana" || mod === "in the morning";
      if (isPm) {
        if (hour === 0 || hour > 12) return { kind: "invalid" };
        if (mod === "de la noche" && hour === 12) hour = 0;
        else if (hour < 12) hour += 12;
      } else if (isAm) {
        if (hour === 0 || hour > 12) return { kind: "invalid" };
        if (hour === 12) hour = 0;
      }
    } else if (hour >= 1 && hour <= 11 && PM_PART_RE.test(text)) {
      hour += 12;
    }
    found.push({ hour, minute: minRaw });
  }
  // One rule holds one time; "a las 9 y a las 18" must be asked about, not cut to the first.
  if (found.length > 1) return { kind: "multiple" };
  if (found.length === 1) return { kind: "ok", ...found[0]! };

  if (/(?<![\p{L}])(?:cada|todas\s+las|every)\s+ma[ñn]anas?(?![\p{L}])|(?<![\p{L}])(?:por|en|de)\s+la\s+ma[ñn]ana(?![\p{L}])|(?<![\p{L}])(?:every|in\s+the)\s+morning(?![\p{L}])/iu.test(text)) {
    return { kind: "ok", hour: 8, minute: 0 };
  }
  if (/(?<![\p{L}])(?:por|en|de)\s+la\s+tarde(?![\p{L}])|(?<![\p{L}])(?:cada|todas\s+las)\s+tardes(?![\p{L}])|(?<![\p{L}])(?:every|in\s+the)\s+afternoon(?![\p{L}])/iu.test(text)) {
    return { kind: "ok", hour: 15, minute: 0 };
  }
  if (/(?<![\p{L}])(?:por|en|de)\s+la\s+noche(?![\p{L}])|(?<![\p{L}])(?:cada\s+noche|todas\s+las\s+noches|every\s+(?:night|evening)|in\s+the\s+evening)(?![\p{L}])/iu.test(text)) {
    return { kind: "ok", hour: 20, minute: 0 };
  }
  return { kind: "none" };
}

function expandRange(from: number, to: number): number[] {
  const days = [from];
  let cur = from;
  while (cur !== to) {
    cur = (cur + 1) % 7;
    days.push(cur);
  }
  return days.sort((a, b) => a - b);
}

function parseWeekdays(text: string): number[] | undefined {
  if (/(?<![\p{L}])(?:entre\s+semana|(?:on\s+|every\s+)?weekdays?)(?![\p{L}])/iu.test(text)) {
    return [1, 2, 3, 4, 5];
  }
  if (/(?<![\p{L}])(?:(?:los\s+)?fines?\s+de\s+semana|(?:on\s+|every\s+)?weekends?)(?![\p{L}])/iu.test(text)) {
    return [0, 6];
  }

  const rangeMatch = text.match(new RegExp(`(?<![\\p{L}])(?:de|from)\\s+(${WEEKDAY_KEYS})\\s+(?:a|to)\\s+(${WEEKDAY_KEYS})(?![\\p{L}])`, "iu"));
  if (rangeMatch) {
    const start = WEEKDAY_MAP[rangeMatch[1]!.toLowerCase()]!;
    const end = WEEKDAY_MAP[rangeMatch[2]!.toLowerCase()]!;
    return expandRange(start, end);
  }

  // Spanish marks a repeat with "cada" or "los" ("el lunes" is a one off). English needs every/each or a plural day:
  // "on Monday" is a one off, "on Mondays" and "every Monday" repeat.
  const spanishMarker = new RegExp(`(?<![\\p{L}])(?:cada|todos?\\s+los|los)\\s+(?:${ES_DAY_KEYS})(?![\\p{L}])`, "iu");
  const spanishPair = new RegExp(`(?<![\\p{L}])(?:${ES_DAY_KEYS})\\s*(?:,|y)\\s*(?:${ES_DAY_KEYS})(?![\\p{L}])`, "iu");
  const englishMarker = new RegExp(`(?<![\\p{L}])(?:every|each)\\s+(?:${EN_DAY_KEYS})(?![\\p{L}])`, "iu");
  const englishPlural = new RegExp(`(?<![\\p{L}])(?:${EN_DAY_PLURALS.join("|")})(?![\\p{L}])`, "iu");
  if (![spanishMarker, spanishPair, englishMarker, englishPlural].some((re) => re.test(text))) return undefined;

  const found = new Set<number>();
  const dayRe = new RegExp(`(?<![\\p{L}])(${WEEKDAY_KEYS})(?![\\p{L}])`, "giu");
  for (const m of text.matchAll(dayRe)) {
    const dow = WEEKDAY_MAP[m[1]!.toLowerCase()];
    if (dow !== undefined) found.add(dow);
  }
  return found.size ? [...found].sort((a, b) => a - b) : undefined;
}

/** Interval rules: "cada hora", "cada 2 horas", "every 15 minutes", "cada media hora". */
function parseInterval(clean: string): ParseRoutineResult | undefined {
  if (/(?<![\p{L}])(?:cada\s+media\s+hora|every\s+half\s+hour)(?![\p{L}])/iu.test(clean)) {
    return { ok: true, rule: { kind: "every_minutes", minutes: 30 } };
  }
  if (/(?<![\p{L}])(?:cada\s+hora|todas\s+las\s+horas|every\s+hour|each\s+hour|hourly)(?![\p{L}])/iu.test(clean)) {
    return { ok: true, rule: { kind: "every_minutes", minutes: 60 } };
  }
  if (/(?<![\p{L}])(?:cada\s+minuto|every\s+minute)(?![\p{L}])/iu.test(clean)) {
    return { ok: true, rule: { kind: "every_minutes", minutes: 1 } };
  }
  const intervalRe = new RegExp(
    `(?<![\\p{L}])(?:cada|every)\\s+(0|\\d{1,4}|${Object.keys(WORD_NUMBERS).join("|")})\\s+(horas?|hours?|hrs?|minutos?|minutes?|mins?)(?![\\p{L}])`,
    "iu",
  );
  const intervalMatch = clean.match(intervalRe);
  if (intervalMatch) {
    const count = parseCountToken(intervalMatch[1]!);
    if (!Number.isFinite(count) || count <= 0) return { ok: false, code: "bad_interval" };
    const isHour = /^h/i.test(intervalMatch[2]!);
    return { ok: true, rule: { kind: "every_minutes", minutes: isHour ? count * 60 : count } };
  }
  return undefined;
}

/**
 * Parses a plain-language Spanish (`es-419`, including voseo) or English routine schedule.
 * Out-of-scope schedules (dates in a year, biweekly/monthly, cron strings) return an explicit failure code.
 */
export function parseRoutine(words: string, opts?: { now?: number; timeZone?: string }): ParseRoutineResult {
  if (opts?.timeZone) zoneOffsetMinutes(opts.now ?? 0, opts.timeZone);
  const clean = words.trim().replace(/\s+/g, " ");
  if (!clean) return { ok: false, code: "empty" };
  if (CRON_RE.test(clean)) return { ok: false, code: "cron_not_supported" };
  if (CALENDAR_DATE_RE.test(clean)) return { ok: false, code: "out_of_scope_calendar_date" };
  if (MULTIWEEK_OR_MONTH_RE.test(clean)) return { ok: false, code: "out_of_scope_multiweek_or_month" };

  const interval = parseInterval(clean);
  if (interval) {
    if (!interval.ok) return interval;
    // An interval rule has no days and no hours: "cada 2 horas los lunes" or "every hour from 9 to 5" is asked about.
    if (parseWeekdays(clean) || TIME_WINDOW_RE.test(clean) || PART_OF_DAY_RE.test(clean) || parseClockTime(clean).kind !== "none") {
      return { ok: false, code: "unsupported_combination" };
    }
    return interval;
  }

  const timeOutcome = parseClockTime(clean);
  if (timeOutcome.kind === "multiple") return { ok: false, code: "unsupported_combination" };
  if (timeOutcome.kind === "invalid") return { ok: false, code: "bad_time" };

  const days = parseWeekdays(clean);
  if (days) {
    const hour = timeOutcome.kind === "ok" ? timeOutcome.hour : DEFAULT_ROUTINE_HOUR;
    const minute = timeOutcome.kind === "ok" ? timeOutcome.minute : 0;
    return { ok: true, rule: { kind: "weekly", days, hour, minute } };
  }

  // Daily rules must carry an explicit recurring daily marker so a one-off "mañana a las 9" never matches.
  const dailyRe =
    /(?<![\p{L}])(?:todos\s+los\s+d[ií]as|cada\s+d[ií]a|diariamente|every\s+day|daily|cada\s+ma[ñn]ana|todas\s+las\s+ma[ñn]anas|every\s+morning|todas\s+las\s+tardes|cada\s+tarde|every\s+afternoon|todas\s+las\s+noches|cada\s+noche|every\s+(?:night|evening))(?![\p{L}])/iu;
  if (dailyRe.test(clean)) {
    const hour = timeOutcome.kind === "ok" ? timeOutcome.hour : DEFAULT_ROUTINE_HOUR;
    const minute = timeOutcome.kind === "ok" ? timeOutcome.minute : 0;
    return { ok: true, rule: { kind: "daily", hour, minute } };
  }

  return { ok: false, code: "unrecognized_schedule" };
}

/**
 * Resolves a local `(y, m, d, hh, mm)` wall time in `timeZone`:
 * - repeated fall-back hours return the first occurrence once per calendar day;
 * - skipped spring-forward hours advance to the next valid minute after the jump.
 */
function resolveWallTimeOnDate(y: number, m: number, d: number, hh: number, mm: number, timeZone: string): number {
  const wallUtc = Date.UTC(y, m - 1, d, hh, mm, 0, 0);
  const offBefore = zoneOffsetMinutes(wallUtc - 12 * 3_600_000, timeZone);
  const offAfter = zoneOffsetMinutes(wallUtc + 12 * 3_600_000, timeZone);
  const candidateOffsets = offBefore === offAfter ? [offBefore] : [Math.max(offBefore, offAfter), Math.min(offBefore, offAfter)];

  for (const off of candidateOffsets) {
    const instant = wallUtc - off * 60_000;
    const p = localParts(instant, timeZone);
    if (p.y === y && p.m === m && p.d === d && p.hh === hh && p.mm === mm) return instant;
  }

  // Skipped by spring-forward: binary search to the exact minute where the offset increases.
  let loMin = Math.floor((wallUtc - Math.max(offBefore, offAfter) * 60_000) / 60_000);
  let hiMin = Math.ceil((wallUtc - Math.min(offBefore, offAfter) * 60_000) / 60_000);
  const baseOff = zoneOffsetMinutes(loMin * 60_000, timeZone);
  while (loMin < hiMin) {
    const mid = Math.floor((loMin + hiMin) / 2);
    if (zoneOffsetMinutes(mid * 60_000, timeZone) === baseOff) loMin = mid + 1;
    else hiMin = mid;
  }
  return loMin * 60_000;
}

/** Computes the next run instant in UTC ms, enforcing battery/charging floors and DST rules. */
export function nextRun(rule: RoutineRule, after: number, opts: { timeZone: string; charging: boolean }): number {
  if (rule.kind === "every_minutes") {
    const floor = opts.charging ? ROUTINE_CHARGING_FLOOR_MINUTES : ROUTINE_BATTERY_FLOOR_MINUTES;
    return after + Math.max(rule.minutes, floor) * 60_000;
  }

  const start = localParts(after, opts.timeZone);
  for (let offset = 0; offset <= 8; offset++) {
    const cal = new Date(Date.UTC(start.y, start.m - 1, start.d + offset));
    const y = cal.getUTCFullYear();
    const m = cal.getUTCMonth() + 1;
    const d = cal.getUTCDate();
    const dow = cal.getUTCDay();
    if (rule.kind === "weekly" && !rule.days.includes(dow)) continue;
    const candidate = resolveWallTimeOnDate(y, m, d, rule.hour, rule.minute, opts.timeZone);
    if (candidate > after) return candidate;
  }
  throw new Error("Could not find next routine occurrence.");
}

function formatRuleClock(hour: number, minute: number, language: SpokenLanguage): string {
  const mm = String(minute).padStart(2, "0");
  if (language === "es-419") return `${hour}:${mm}`;
  return `${hour % 12 || 12}:${mm} ${hour < 12 ? "AM" : "PM"}`;
}

function formatDayList(days: readonly number[], t: Translator): string {
  const names = days.map((d) => t(`HM-BOT-04.routine.day.${DAY_KEYS[d]!}`));
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return t("HM-BOT-04.routine.dayList.pair", { a: names[0]!, b: names[1]! });
  return t("HM-BOT-04.routine.dayList.last", { rest: names.slice(0, -1).join(", "), last: names[names.length - 1]! });
}

function capitalizeFirst(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

/** Renders the rule's cadence in the user's locale using `HM-BOT-04.routine.rule.*` keys. */
export function describeRoutine(rule: RoutineRule, t: Translator, opts?: { language?: SpokenLanguage }): string {
  const language: SpokenLanguage = opts?.language ?? (t("HM-BOT-04.routine.rule.everyHour") === "Cada hora" ? "es-419" : "en");
  if (rule.kind === "every_minutes") {
    if (rule.minutes < ROUTINE_BATTERY_FLOOR_MINUTES) {
      return t("HM-BOT-04.routine.rule.floored", { minutes: Math.max(rule.minutes, ROUTINE_CHARGING_FLOOR_MINUTES) });
    }
    if (rule.minutes === 60) return t("HM-BOT-04.routine.rule.everyHour");
    if (rule.minutes % 60 === 0) return t("HM-BOT-04.routine.rule.everyHours", { count: rule.minutes / 60 });
    return t("HM-BOT-04.routine.rule.everyMinutes", { minutes: rule.minutes });
  }

  const time = formatRuleClock(rule.hour, rule.minute, language);
  if (rule.kind === "daily") return t("HM-BOT-04.routine.rule.daily", { time });

  const sorted = [...new Set(rule.days)].sort((a, b) => a - b);
  if (sorted.length === 5 && sorted.every((d, i) => d === i + 1)) {
    return t("HM-BOT-04.routine.rule.weekdays", { time });
  }
  if (sorted.length === 2 && sorted[0] === 0 && sorted[1] === 6) {
    return t("HM-BOT-04.routine.rule.weekends", { time });
  }
  return t("HM-BOT-04.routine.rule.weekly", { days: capitalizeFirst(formatDayList(sorted, t)), time });
}

/** Formats the routine status subtitle (`Cada hora · próxima hacia las 10:00 · última 9:02, sin novedades`). */
export function formatRoutineStatus(input: {
  rule: RoutineRule;
  nextAt?: number;
  lastRun?: { at: number; changed: boolean; failedReason?: string };
  timeZone: string;
  language: SpokenLanguage;
  t: Translator;
}): string {
  const parts = [describeRoutine(input.rule, input.t, { language: input.language })];
  if (input.nextAt !== undefined) {
    parts.push(input.t("HM-BOT-04.routine.next", { time: spokenClock(input.nextAt, input.timeZone, input.language) }));
  }
  if (input.lastRun !== undefined) {
    const head = input.t("HM-BOT-04.routine.last", { time: spokenClock(input.lastRun.at, input.timeZone, input.language) });
    if (input.lastRun.failedReason !== undefined) {
      parts.push(`${head}, ${input.t("HM-BOT-04.routine.failed", { reason: input.lastRun.failedReason })}`);
    } else if (!input.lastRun.changed) {
      parts.push(`${head}, ${input.t("HM-BOT-04.routine.none")}`);
    } else {
      parts.push(head);
    }
  }
  return parts.join(" · ");
}
