import { outcomeCopyKey, type Outcome } from "@hermit/core";

/** Why a Boost turn or session ended. A stop the user asked for is "stopped"; every other code is boost_unavailable. */
export const BOOST_CODES = [
  "stopped",
  "connect_timeout",
  "token_timeout",
  "closed",
  "version_mismatch",
  "model_mismatch",
  "profile_mismatch",
  "capability",
  "busy",
  "too_large",
  "line_too_long",
  "protocol",
  "engine_failed",
] as const;
export type BoostCode = (typeof BOOST_CODES)[number];

/** The codes that mean "this computer runs another Hermit Boost": the notice asks to update it. */
const UPDATE: readonly BoostCode[] = ["version_mismatch", "model_mismatch", "profile_mismatch"];

export class BoostError extends Error {
  readonly code: BoostCode;
  /** CT-04. */
  readonly outcome: Outcome;
  /** Show "Update Hermit Boost" (decision 3). */
  readonly update: boolean;
  constructor(code: BoostCode, message: string = code) {
    super(`${code}: ${message}`);
    this.name = "BoostError";
    this.code = code;
    this.outcome = code === "stopped" ? "stopped" : "boost_unavailable";
    this.update = UPDATE.includes(code);
  }
}

/** The words and the one action a failed Boost turn shows (CT-10 keys, both locales). */
export function boostNotice(err: BoostError): { text: string; action: string } {
  if (err.update) return { text: "common.boost.updateNeeded", action: "common.boost.update" };
  return { text: outcomeCopyKey(err.outcome), action: err.outcome === "stopped" ? "common.retry" : "common.boost.runOnPhone" };
}
