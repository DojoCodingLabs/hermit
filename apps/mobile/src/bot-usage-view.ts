// HM-SET-01's usage by bot (#101): what the screen says about one bot, in code's words from packages/copy. Model time is
// what this phone measured; battery is a line only once a phone measured it (#81 point 9), as an estimate.
import { batteryEstimate, type BatteryMeasurement } from "@hermit/core";
import type { BotUsageRow } from "@hermit/runtime";

type Translator = (key: string, vars?: Record<string, string>) => string;

/** Whole minutes; more than nothing but under half a minute reads "<1", never "0". */
export function minutesWord(ms: number): string {
  const minutes = Math.round(Math.max(0, ms) / 60_000);
  return minutes === 0 && ms > 0 ? "<1" : String(minutes);
}

/** Today's total, today's chat and background, the week's, and today's battery when a measurement backs it. */
export function usageLines(row: BotUsageRow, t: Translator, battery: BatteryMeasurement | undefined): string[] {
  const { today, week } = row;
  const lines = [
    t("HM-SET-01.botUsageTime", { minutes: minutesWord(today.chatMs + today.backgroundMs) }),
    t("HM-SET-01.botUsageSplit", { chat: minutesWord(today.chatMs), background: minutesWord(today.backgroundMs) }),
    t("HM-SET-01.botUsageWeek", { minutes: minutesWord(week.chatMs + week.backgroundMs), chat: minutesWord(week.chatMs), background: minutesWord(week.backgroundMs) }),
  ];
  const percent = today.batteryMs > 0 ? batteryEstimate(today.batteryMs, battery) : undefined;
  if (percent !== undefined) lines.push(t("HM-SET-01.botUsageBattery", { percent: String(percent) }));
  return lines;
}
