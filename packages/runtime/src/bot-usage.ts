import type { BatteryMeasurement, Bot, BotLook, BotUsage, ModelTime } from "@hermit/core";

/**
 * #101 (HM-SET-01, spec 6.7, #81 point 9): usage by bot as Settings shows it. Every bot, Hermit first and then in the
 * order they were made, with its model time today and over the last 7 local days, chat apart from background. Measured
 * on this phone and kept in `bot_days`; nothing here is sent anywhere.
 */
export interface BotUsageRow {
  botId: string;
  name: string;
  primary: boolean;
  /** Absent for Hermit, who wears the crab. */
  look?: BotLook;
  today: ModelTime;
  week: ModelTime;
}

export interface BotUsageView {
  rows: BotUsageRow[];
  /** What a battery estimate is made from; absent until a phone measured it (#105), so no battery number is shown. */
  battery?: BatteryMeasurement;
}

const none = (): ModelTime => ({ chatMs: 0, backgroundMs: 0, batteryMs: 0 });

export function botUsageView(bots: readonly Bot[], usage: readonly BotUsage[], battery: BatteryMeasurement | undefined): BotUsageView {
  const byBot = new Map(usage.map((u) => [u.botId, u]));
  const rows = bots.map((bot): BotUsageRow => {
    const u = byBot.get(bot.id);
    return { botId: bot.id, name: bot.name, primary: bot.primary, ...(bot.look ? { look: bot.look } : {}), today: u?.today ?? none(), week: u?.week ?? none() };
  });
  return { rows, ...(battery ? { battery } : {}) };
}
