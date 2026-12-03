package io.dojocoding.hermit.night

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters

/**
 * #99: woken by WorkManager every 15 minutes, charging or not. It only boots the HermitBotsWake headless task inside
 * this worker and waits for it: one small step of about 90 s fits well within WorkManager's ten minutes, so no
 * foreground service is needed. Every rule (battery and heat guards, how often, the daily budget, what runs) is decided
 * in JavaScript, which also holds the run lock it shares with the night shift.
 */
class BotsWakeWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val context = applicationContext
    if (!NightScheduler.prefs(context).getBoolean(NightScheduler.BOTS_SCHEDULED, false)) return Result.success()
    // A night pass holds the run lock: JavaScript would find it busy, so nothing is booted beside it.
    if (NightService.running) return Result.success()
    NightScheduler.mark(context, NightScheduler.LAST_BOTS_WAKE)
    NightJs.runAndWait(context, NightJs.WORKER_TIMEOUT_MS, NightJs.BOTS_TASK)
    return Result.success()
  }
}
