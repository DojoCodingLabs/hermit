// HM-BOT-03 and HM-BOT-04's routines (#97): what the screens say about one, all in code's words from packages/copy.
// The line said back is the decision's (#83): the rule, "around" the next run (never exact, Q202), the last run and how
// it went, a failure with its code-written reason.
import { formatRoutineStatus, describeRoutine, type Translator } from "@hermit/core/routine-parse";
import type { RoutineRun } from "@hermit/core";
import type { RoutinePreview, RoutineRefusal, RoutineView } from "@hermit/runtime";
import { ROUTINE_RUN_REASONS } from "@hermit/runtime/bot-api";

type Language = "es-419" | "en";

/** A failure's reason in words; a code no copy words reads as the general one. */
function reasonWords(reason: string | undefined, t: Translator): string {
  const known = (ROUTINE_RUN_REASONS as readonly string[]).includes(reason ?? "") ? reason! : "error";
  return t(`HM-BOT-04.routineReason.${known}`);
}

/** "Cada hora · próxima hacia las 10:00 · última 9:02, sin novedades". Off or paused, only the rule. */
export function routineLine(r: RoutineView, t: Translator, language: Language, timeZone: string): string {
  const last = r.lastRun;
  return formatRoutineStatus({
    rule: r.rule,
    ...(r.active && r.nextRunAt !== undefined ? { nextAt: r.nextRunAt } : {}),
    ...(last
      ? { lastRun: { at: last.startedAt, changed: last.changed, ...(last.state === "failed" ? { failedReason: reasonWords(last.reason, t) } : {}) } }
      : {}),
    timeZone,
    language,
    t,
  });
}

/** The words read back before they are saved, or why they can't be. */
export function previewLine(p: RoutinePreview, t: Translator, language: Language, timeZone: string): string {
  if (p.kind === "refused") return t("HM-BOT-04.routineCantParse");
  return formatRoutineStatus({ rule: p.rule, nextAt: p.nextAt, timeZone, language, t });
}

/** Only the rule, for a routine not saved yet whose next run isn't known (HM-BOT-03's list). */
export const ruleLine = (p: Extract<RoutinePreview, { kind: "ok" }>, t: Translator, language: Language) => describeRoutine(p.rule, t, { language });

/** One run in the history sheet: how it went, and whether it was a test. */
export function runLine(run: RoutineRun, t: Translator): { state: string; test: boolean } {
  const state =
    run.state === "running" ? t("HM-BOT-04.routineRun.running")
    : run.state === "done" ? t("HM-BOT-04.routineRun.done")
    : t("HM-BOT-04.routineRun.failed", { reason: reasonWords(run.reason, t) });
  return { state, test: run.test };
}

const REFUSAL_KEYS: Readonly<Record<RoutineRefusal, string>> = {
  not_found: "HM-BOT-04.routineGone",
  too_many_routines: "HM-BOT-04.routineLimit",
  cant_parse: "HM-BOT-04.routineCantParse",
  busy: "HM-BOT-04.routineTestBusy",
  // #98: a proposal's offer used or expired.
  offer_gone: "HM-CHAT-01.routine.gone",
  // #98, ruling R6: a tainted proposal is saved only after its review.
  needs_review: "HM-CHAT-01.routine.tainted",
};

export const routineRefusalKey = (reason: RoutineRefusal): string => REFUSAL_KEYS[reason];
