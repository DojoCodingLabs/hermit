// Your keys never reach the model: what stays sealed on the phone (docs/architecture.md, "Storage") on one side of a
// wall, what the model works with on the other. Drawn in HTML and CSS; every label is real text.
import type { T } from "../lib/i18n";
import { Glyph } from "./glyphs";

const SEALED = ["keysVault", "keysSeed", "keysApproval"] as const;
const SEEN = ["keysWords", "keysMenu", "keysOthers"] as const;

export function KeyWall({ t }: { t: T }) {
  const k = (key: string) => t(`HM-SITE-01.${key}`);
  return (
    <div className="keys">
      <div className="keys-text">
        <h3 id="keys-title" className="display">{k("keysTitle")}</h3>
        <p>{k("keysBody")}</p>
      </div>
      <figure className="key-wall">
        <div className="key-side sealed">
          <p className="key-label">
            <Glyph name="lock" />
            {k("keysSealedLabel")}
          </p>
          <ul>
            {SEALED.map((key) => (
              <li key={key}>{k(key)}</li>
            ))}
          </ul>
        </div>
        <div className="key-divide">
          <span className="key-stop" aria-hidden="true"><Glyph name="cross" /></span>
          <span className="key-divide-label">{k("keysWall")}</span>
        </div>
        <div className="key-side model">
          <p className="key-label">{k("keysModelLabel")}</p>
          <ul>
            {SEEN.map((key) => (
              <li key={key}>{k(key)}</li>
            ))}
          </ul>
        </div>
        <figcaption>{k("keysNote")}</figcaption>
      </figure>
    </div>
  );
}
