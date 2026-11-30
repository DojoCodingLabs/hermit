// Preview only: stands in for apps/mobile/src/adapters/* (native modules, Keystore, QVAC, the phone's settings).
// Every function answers with what a healthy Galaxy S26 on Wi-Fi would report; nothing reaches a device.
import type { StopSignal } from "@hermit/core";
import { LAB_CLOCK, type LabEngine, type LabPorts, type PhoneFacts } from "@hermit/eval";
import { initialPlan, PROFILES, profileForPlan, type HardwareFacts } from "@hermit/model";
import { permissionRow, remindersRow } from "@hermit/runtime";
import { scene } from "../scene";

const ok = <T>(v: T) => () => Promise.resolve(v);
const off = () => () => {};

export class NotWiredError extends Error {
  constructor(readonly slices: string[]) {
    super(`not wired: ${slices.join(", ")}`);
    this.name = "NotWiredError";
  }
}
export class ApprovalSignError extends Error {
  constructor(readonly code: string) {
    super(`Approval not signed: ${code}`);
    this.name = "ApprovalSignError";
  }
}

// Runtime wiring (unused: the preview provides its own Hermit).
export const createPorts = ok({});
export const devicePlan = ok(undefined);
export const loadPlan = ok(undefined);
export const allowedCpus = () => undefined;
export const setOutboundSink = () => {};
export const startCapture = ok(undefined);
export const startNightScheduler = () => () => {};
export const liveHermit = () => undefined;
export const nightErasing = () => false;
export const releaseModel = ok(undefined);
export const forgetBotCaches = ok(undefined);
export const setCacheOwners = () => {};
export const pendingErase = ok(undefined);
export const countedFetch = (...a: Parameters<typeof fetch>) => fetch(...a);
export const MISSING: unknown[] = [];

// Device and model.
export const deviceFacts = ok({ network: "wifi" as const, freeBytes: 96 * 1024 ** 3 });
export const phoneFacts = deviceFacts;
// HM-ONB-05's shot ("below") is an older phone: under 3 GB of RAM and no dot product.
export const floorFacts = ok(scene.variant === "below"
  ? { platform: "android" as const, apiLevel: 29, abis: ["arm64-v8a", "armeabi-v7a"], totalRamBytes: 2.8 * 1024 ** 3, isLowRamDevice: false, dotprod: false, manufacturer: "samsung", model: "SM-A105M", soc: "Exynos 7884" }
  : { platform: "android" as const, apiLevel: 36, abis: ["arm64-v8a"], totalRamBytes: 11.2 * 1024 ** 3, isLowRamDevice: false, dotprod: true, manufacturer: "samsung", model: "SM-S942B", soc: "SM8850" });
export const nightConditions = ok({ charging: true, batteryLevel: 0.82, network: "wifi", screenOn: false, idleMinutes: 45 });
export const onReconnect = off;
export const pauseDownloadWhenLeaving = off;
export const openStorageSettings = ok(undefined);
export const modelFile = () => ({ exists: false, uri: "file:///model.gguf", size: 0 });
export const verifiedSha256 = () => undefined;
export const modelReady = () => scene.variant !== "fresh";
export const partialModel = () => (scene.variant === "progress" ? 1_240_000_000 : 0);
export function downloadModel(_url: string, from: number, onProgress: (n: number) => void) {
  // The download screen shows its progress state: a slice arrives, then the stream stays open.
  setTimeout(() => onProgress(from + 1_240_000_000), 50);
  return new Promise(() => {});
}
export function onModelLoading(_l: (loading: boolean) => void) {
  return () => {};
}
export const checkModelUpdate = ok(undefined);
export const modelUpdateState = () => ({ kind: "idle" });
export const onModelUpdate = off;
export const qvacEngine = {};

// Permissions (HM-ONB-03, HM-SET-01).
export const requestNotificationAccess = ok(true);
export const requestCalendarAccess = ok(true);
export const calendarAccessGranted = () => Promise.resolve(scene.variant !== "forbidden");
export const requestContactsPermission = ok(true);
export const requestReminderPermission = ok(true);
export const setUpApprovals = ok(true);
export const notificationAccessEnabled = () => scene.variant !== "forbidden";
export const openNotificationAccessSettings = ok(undefined);
export const openAppSettings = ok(undefined);
export const openBatterySettings = () => true;
export async function readPermissions() {
  return [
    permissionRow("notifications", { kind: "special", enabled: true }),
    permissionRow("calendar", { kind: "prompt", status: "granted", canAskAgain: true }),
    permissionRow("contacts", { kind: "prompt", status: "denied", canAskAgain: false }),
    remindersRow({ kind: "prompt", status: "granted", canAskAgain: true }, { kind: "special", enabled: false }),
    permissionRow("fingerprint", { kind: "special", enabled: true }),
    permissionRow("microphone", { kind: "not_used" }),
    permissionRow("autofill", { kind: "special", enabled: false }),
  ];
}
export const actOnPermission = ok(undefined);

// App lock and fingerprint.
export const appLockEnabled = () => scene.variant === "locked";
export const saveAppLock = ok(undefined);
// The copy keeps its default biometric name: an Android phone's fingerprint.
export const applyBiometricName = ok(undefined);
export const phoneSecurity = ok("biometric" as const);
// The lock screen's shot waits at its own prompt, as on the phone before the fingerprint.
export const confirmOwner = () => (scene.variant === "locked" ? new Promise<boolean>(() => {}) : Promise.resolve(true));
export const onPrompt = off;
export const trackPrompt = <T>(run: () => Promise<T>) => run();
export const confirmWithFingerprint = ok({ kind: "ok" });
export const authenticate = () => new Promise(() => {});
export const signLogin = ok("3045");
export const approvalKeyPort = {};

// Vault and autofill.
export const clearPendingCopy = ok(undefined);
export const copySensitive = ok(true);
export const secureScreen = ok(true);
// HM-VAULT-03's preview and done shots: a picked Chrome export (the fake vault answers with its preview).
const importing = scene.variant === "preview" || scene.variant === "done";
export const pickCsvFile = ok(importing ? { kind: "picked" as const, file: { uri: "content://downloads/1", name: "Chrome Passwords.csv", size: 4_812, canDelete: true } } : { kind: "cancelled" as const });
export const readCsvFile = ok(importing ? { kind: "bytes" as const, bytes: new Uint8Array(1) } : { kind: "unreadable" as const });
export const deleteCsvFile = ok(true);
export const autofillSelected = () => false;
export const openAutofillSettings = () => {};
export function pendingFill(id: string) {
  return {
    kind: "request" as const,
    request: {
      id, kind: "form", packageName: "com.mercadolibre", certDigests: ["ab12"], web: [], origin: "", appLabel: "Mercado Libre",
      fields: [
        { id: "f1", hint: "name", autofillHints: ["personName"] },
        { id: "f2", hint: "email", autofillHints: ["emailAddress"] },
        { id: "f3", hint: "phone", autofillHints: ["phone"] },
      ],
    },
  };
}
export const completeFill = () => true;
export const cancelFill = () => {};

// Night shift.
export const backgroundStatus = () => ({ supported: true, scheduled: true, ignoringBatteryOptimizations: false, notificationsAllowed: true, lastStartedAt: Date.now() - 8 * 3600_000 });
export const syncNightSchedule = ok(undefined);
export const wakeNightShift = ok(undefined);

// Erase (HM-SET-03).
export const confirmErase = ok(true);
export const eraseEverything = () => new Promise(() => {});
export const phoneHasLock = ok(true);
export const walletBalance = ok("127.45 USD₮");

// Browser (HM-WEB-02).
export const browserAvailable = () => true;
export const browserMultiProfile = () => true;
export const browserRecorder = () => true;
export const siteProfile = (origin: string) => `site_${origin.length}`;
export const countBrowserRequest = () => {};
export const clearSiteData = ok(true);

// Wallet.
export const copyAddress = ok(true);
export const copyLogValue = ok(true);
export const walletBundleAvailable = () => false;
export const appVersion = () => "0.1.0-preview.1";
export const startWalletWorklet = () => ({});

// Device lab (HM-SET-10): a made-up phone, named after the Examplecorp EX-1000 of
// scripts/devices/fixtures/good-report.json (its plan comes from initialPlan, so it differs from that fixture's).
// The engine answers at once, so a finished run can be shot; scene.variant "running" keeps one call open for the
// shot of a run in progress, and "battery" turns battery saver on. The clock starts at LAB_CLOCK and steps a set
// amount on each read, so the report's date and times are the same on every run.
const labHardware: HardwareFacts = {
  platform: "android",
  model: "EX-1000",
  soc: "XC9000",
  totalRamBytes: 7.5 * 1024 ** 3,
  isLowRamDevice: false,
  clusters: [
    { cpus: [0, 1, 2, 3], maxFreqKHz: 2_000_000 },
    { cpus: [4, 5, 6], maxFreqKHz: 2_600_000 },
    { cpus: [7], maxFreqKHz: 3_100_000 },
  ],
  logicalCores: 8,
  allowedCpus: [0, 1, 2, 3, 4, 5, 6, 7],
  cpuFeatures: { dotprod: true, i8mm: true, sve2: false, sme2: false },
};
const labFacts: PhoneFacts = {
  manufacturer: "Examplecorp",
  model: "EX-1000",
  socManufacturer: "Examplechip",
  socModel: "XC9000",
  totalRamBytes: labHardware.totalRamBytes,
  lowRam: false,
  androidRelease: "15",
  apiLevel: 35,
  abis: ["arm64-v8a"],
  logicalCores: labHardware.logicalCores,
  clusters: labHardware.clusters,
  cpuFeatures: labHardware.cpuFeatures,
  allowedCpus: labHardware.allowedCpus,
  cpuset: "0-7",
  batterySaver: scene.variant === "battery",
};

export const inTurn = () => false;
export const batterySaverOn = () => scene.variant === "battery";
export const copyReport = ok(undefined);
export const keepScreenOn = ok(undefined);
export const openReportForm = ok(undefined);
export const shareReport = ok(undefined);

export async function labSetup() {
  const plan = initialPlan(labHardware);
  return { profile: profileForPlan(PROFILES[0]!, plan), plan, allowedCores: labHardware.allowedCpus.length, facts: labFacts };
}

/** Waits `ms`, ending early when `signal` fires: the same contract as the phone's port, so the lab's caps really wait. */
const waitFor = (ms: number, signal: StopSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });

const labEngine = (): LabEngine => ({
  complete: async (req) => {
    const { signal } = req;
    if (scene.variant === "running") {
      await new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true }));
    }
    for (let i = 0; i < 3; i++) req.onToken?.("…");
    await (signal ? waitFor(40, signal) : new Promise<void>((resolve) => setTimeout(resolve, 40)));
    return { text: "Listo.", toolCalls: [], stats: { tokensPerSecond: 42 } };
  },
  close: async () => {},
});

/** How far the made-up clock moves on each read. */
const LAB_STEP_MS = 250;

export function labPorts(_profile: unknown): LabPorts {
  let clock = LAB_CLOCK.now;
  return {
    load: async () => labEngine(),
    thermal: () => 0,
    sleep: waitFor,
    now: () => (clock += LAB_STEP_MS),
  };
}
