// A plan you can watch: a WhatsApp reply as the steps Hermit's code takes, with the fingerprint where it happens.
// HTML and CSS only. Where the browser supports scroll-driven animations, each step lights up as it scrolls in;
// with reduced motion, or without that support, every step simply shows.
import type { T } from "../lib/i18n";
import { Glyph } from "./glyphs";

/** Copy: `planStep<N>Who`, `planStep<N>Title`, `planStep<N>Body`. Step 4 is the one that waits for you. */
const STEPS = [1, 2, 3, 4, 5, 6] as const;
const YOURS = 4;

export function ReplyPlan({ t }: { t: T }) {
  const k = (key: string) => t(`HM-SITE-01.${key}`);
  return (
    <section id="plan" className="section plan" aria-labelledby="plan-title">
      <div className="wrap">
        <header className="section-head split-head">
          <div>
            <p className="kicker">{k("planKicker")}</p>
            <h2 id="plan-title" className="display section-title">
              {k("planTitleA")} <em>{k("planTitleB")}</em>
            </h2>
          </div>
          <p className="section-lede">{k("planIntro")}</p>
        </header>
        <ol className="plan-steps" aria-label={k("planStepsLabel")}>
          {STEPS.map((n) => (
            <li key={n} className={n === YOURS ? "plan-step yours" : "plan-step"}>
              <span className="plan-marker" aria-hidden="true">
                {n === YOURS ? <Glyph name="fingerprint" /> : n}
              </span>
              <p className="plan-who">{k(`planStep${n}Who`)}</p>
              <h3>{k(`planStep${n}Title`)}</h3>
              <p>{k(`planStep${n}Body`)}</p>
            </li>
          ))}
        </ol>
        <p className="fine-note plan-note">{k("planNote")}</p>
      </div>
    </section>
  );
}
