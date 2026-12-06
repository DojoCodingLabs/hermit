// What Hermit is built on, grouped by role, as text only. On the home page this is where the partners line lives
// (lib/site-config.mjs, SHOW_PARTNERS): the three logos together, in order, with the signature and the not-affiliated
// line, so the page's footer leaves it out. With the partners line off, only the groups show.
import type { T } from "../lib/i18n";
import { SHOW_PARTNERS } from "../lib/site-config.mjs";
import { Signature } from "./chrome";

/** Each role: its label key, its note key, and the parts (product names stay as they are; a key is translated). */
const ROLES = [
  { role: "builtInference", note: "builtInferenceNote", parts: ["QVAC", "BotPsy-0.8B"] },
  { role: "builtWallet", note: "builtWalletNote", parts: ["WDK", { key: "builtUsdt" }] },
  { role: "builtRuntime", note: "builtRuntimeNote", parts: [{ key: "builtBare" }] },
] as const;

export function BuiltOn({ t }: { t: T }) {
  const k = (key: string) => t(`HM-SITE-01.${key}`);
  return (
    <div className="built">
      <h3 className="group-label built-title">{k("builtTitle")}</h3>
      <ul className="built-roles" aria-label={k("builtListLabel")}>
        {ROLES.map(({ role, note, parts }) => (
          <li key={role}>
            <p className="built-role">{k(role)}</p>
            <p className="built-parts">
              {parts.map((part, i) => (
                <span key={i}>{typeof part === "string" ? part : k(part.key)}</span>
              ))}
            </p>
            <p className="built-note">{k(note)}</p>
          </li>
        ))}
      </ul>
      {SHOW_PARTNERS ? <Signature label={t("common.partnersLabel")} /> : null}
    </div>
  );
}
