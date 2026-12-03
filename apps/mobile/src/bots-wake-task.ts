// #99: the headless bots' wake. BotsWakeWorker (WorkManager, every 15 minutes, charging or not) boots JavaScript
// without a screen and runs this once: it opens the encrypted database and the runtime, runs at most one small step
// under the battery and heat guards (wakeBots), brings the job's schedule in line, and returns. Safe to run beside the
// app or the night shift: the run lock in the database lets only one pass through.
import { createHermit } from "@hermit/runtime";
import { PROFILES, profileForPlan } from "@hermit/model";
import { createPorts, devicePlan, liveHermit, nightErasing, releaseModel, setOutboundSink, syncBotsWake, wakeBots } from "./adapters";
import { pendingErase } from "./adapters/erase";

/** Nobody is there to approve: an alone turn never asks anyway, and money and logins stay notes. */
const noApprovals = { request: async () => ({ kind: "denied" as const }) };

export async function botsWakeHeadlessTask(): Promise<void> {
  try {
    // The app is open in this JavaScript context: use its runtime, never a second one.
    const live = liveHermit();
    if (live) {
      await wakeBots(live);
      return;
    }
    // SL-26: an interrupted erase finishes in the app first; nothing opens the database before that.
    if (nightErasing() || (await pendingErase())) return;
    const ports = await createPorts(noApprovals);
    const plan = await devicePlan();
    const hermit = createHermit(ports, plan ? profileForPlan(PROFILES[0]!, plan) : PROFILES[0]!);
    if (nightErasing()) return;
    await hermit.init();
    // FR-PRIV-02: hosts a bot reaches through the cage in a wake count on the privacy screen too, until an erase.
    setOutboundSink((url) => (nightErasing() ? Promise.resolve() : hermit.hosts.record(url)));
    try {
      await wakeBots(hermit);
      await syncBotsWake(hermit);
    } finally {
      // Free the model's memory unless the app opened in the meantime and may use it.
      if (!liveHermit()) await releaseModel();
    }
  } catch (err) {
    console.warn("[hermit] headless bots wake failed:", err instanceof Error ? `${err.name}: ${err.message}` : String(err));
  }
}
