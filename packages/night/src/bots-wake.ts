import { BATTERY_FLOOR_PERCENT, THERMAL_PAUSE_STATUS, type DeviceState } from "./conditions.ts";

/*
 * #99 (spec 6.7 and 7, Q202, decided in #81 point 1): bots' wakes. A second unique periodic WorkManager job,
 * `hermit-bots-wake`, wakes JavaScript every 15 minutes with no charging constraint; the native side only boots the
 * headless task, and this plan decides whether that wake runs a bot, and what. One small step per wake.
 */

/** The native job's unique name, next to the night shift's `hermit-night-wake`. */
export const BOTS_WAKE_WORK = "hermit-bots-wake";
/** WorkManager's minimum period for periodic work: the job wakes this often, and JS decides. */
export const BOTS_WAKE_PERIOD_MINUTES = 15;
/** While charging, a step at most every 15 minutes. */
export const BOTS_CHARGING_GAP_MS = 15 * 60_000;
/** On battery, a step at most every 60 minutes (Q202). */
export const BOTS_BATTERY_GAP_MS = 60 * 60_000;
/** Across all bots, background model time on battery is capped at 45 minutes a day (spec 7). Charging has no cap. */
export const BOTS_BATTERY_MODEL_MS_PER_DAY = 45 * 60_000;

export interface BotsWakeState {
  /** When the latest wake step started (epoch ms), charging or not; absent when none ever ran. */
  lastStepAt?: number;
  /** Background model time on battery today, across all bots (`bot_days.model_ms_battery`). */
  batteryModelMsToday: number;
  /** Handoff tasks that wait and may run now (their receiver has budget), oldest first. */
  handoffs: readonly string[];
  /** Active routines with their next run time. */
  routines: ReadonlyArray<{ id: string; nextRunAt: number }>;
}

export type BotsWakeStep = { kind: "handoff"; taskId: string } | { kind: "routine"; routineId: string };

export type BotsWakePause = "hot" | "battery_low" | "power_save" | "too_soon" | "battery_budget" | "nothing_due";

export type BotsWakePlan =
  /** `charging`: the reading the step ran under, so its model time is counted against the battery or not. */
  | { run: true; charging: boolean; step: BotsWakeStep }
  | { run: false; reason: BotsWakePause };

/**
 * The guards before anything else, heat first: paused at thermal status 2 or more, below 30% battery (charging or not)
 * and in battery saver. A reading that can't be read blocks, as `blockers()` does for the night shift.
 */
function guard(device: DeviceState): BotsWakePause | undefined {
  if (!Number.isFinite(device.thermalStatus) || device.thermalStatus >= THERMAL_PAUSE_STATUS) return "hot";
  if (!Number.isFinite(device.batteryPercent) || device.batteryPercent < BATTERY_FLOOR_PERCENT) return "battery_low";
  if (device.powerSave !== false) return "power_save";
  return undefined;
}

/**
 * Whether this wake runs, and what: the guards, then how long since the last step (an hour on battery, 15 minutes while
 * charging), then the day's battery budget, then one step. A handoff that waits goes before a routine (spec 7); among
 * routines, the one whose run came first has waited longest and goes first.
 */
export function botsWakePlan(device: DeviceState, state: BotsWakeState, now: number): BotsWakePlan {
  const blocked = guard(device);
  if (blocked) return { run: false, reason: blocked };
  const charging = device.charging === true;
  const gap = charging ? BOTS_CHARGING_GAP_MS : BOTS_BATTERY_GAP_MS;
  // A step stamped after now (the clock moved back) is ignored, so a wrong clock never holds every later wake.
  const last = state.lastStepAt !== undefined && state.lastStepAt <= now ? state.lastStepAt : undefined;
  if (last !== undefined && now - last < gap) return { run: false, reason: "too_soon" };
  if (!charging && state.batteryModelMsToday >= BOTS_BATTERY_MODEL_MS_PER_DAY) return { run: false, reason: "battery_budget" };
  const [taskId] = state.handoffs;
  if (taskId !== undefined) return { run: true, charging, step: { kind: "handoff", taskId } };
  const due = state.routines.filter((r) => r.nextRunAt <= now);
  const oldest = due.reduce<(typeof due)[number] | undefined>((a, r) => (a === undefined || r.nextRunAt < a.nextRunAt ? r : a), undefined);
  if (oldest) return { run: true, charging, step: { kind: "routine", routineId: oldest.id } };
  return { run: false, reason: "nothing_due" };
}

/**
 * What to tell the native scheduler: the job runs only while an active routine or a waiting handoff may need it, so a
 * phone with neither never boots JavaScript every 15 minutes for nothing. A reboot is handled natively (the boot receiver).
 */
export function botsScheduleAction(wanted: boolean, scheduled: boolean): "enqueue" | "cancel" | "none" {
  if (wanted && !scheduled) return "enqueue";
  if (!wanted && scheduled) return "cancel";
  return "none";
}
