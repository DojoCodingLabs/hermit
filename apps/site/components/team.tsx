// Bots as a team: Hermit at the top and three of the app's bot templates (apps/mobile/src/bot-templates.ts), each
// with its job and the skills the template grants. Bots are built on the default branch but not in the published
// preview APK yet, and the section says so.
import type { T } from "../lib/i18n";
import { BrandImage } from "./brand-image";

/** Example bots from the app's templates: copy `team<Id>Name` and `team<Id>Role`, skills `skill<Id>`. */
const BOTS = [
  { id: "Agenda", look: "stone", skills: ["Calendar", "Reminders", "Notes"] },
  { id: "Inbox", look: "ink", skills: ["MailRead", "Notes"] },
  { id: "Travel", look: "sand", skills: ["WebRead", "Notes"] },
] as const;

export function Team({ t }: { t: T }) {
  const k = (key: string) => t(`HM-SITE-01.${key}`);
  return (
    <section id="team" className="section team" aria-labelledby="team-title">
      <div className="wrap team-grid">
        <div className="team-text">
          <p className="kicker">{k("teamKicker")}</p>
          <h2 id="team-title" className="display section-title">
            {k("teamTitleA")} <em>{k("teamTitleB")}</em>
          </h2>
          <p className="section-lede">{k("teamBody")}</p>
          <p className="team-modes">{k("teamModes")}</p>
          <p className="status-note">
            <span className="status-pill">
              <span className="ring" aria-hidden="true" />
              {k("teamStatusLabel")}
            </span>
            <span>{k("teamStatus")}</span>
          </p>
        </div>
        <ul className="roster" aria-label={k("teamListLabel")}>
          <li className="roster-lead">
            <span className="avatar avatar-hermit">
              <BrandImage light="mascot/rig/mark.svg" dark="mascot/rig/mark-dark.svg" alt={k("teamHermitAlt")} width={693} height={601} />
            </span>
            <div className="roster-text">
              <h3>
                Hermit <span className="roster-tag">{k("teamHermitTag")}</span>
              </h3>
              <p>{k("teamHermitRole")}</p>
            </div>
          </li>
          {BOTS.map((bot) => (
            <li key={bot.id}>
              <span className={`avatar avatar-${bot.look}`} aria-hidden="true">
                {k(`team${bot.id}Name`).charAt(0)}
              </span>
              <div className="roster-text">
                <h3>{k(`team${bot.id}Name`)}</h3>
                <p>{k(`team${bot.id}Role`)}</p>
                <ul className="chips" aria-label={k("teamSkillsLabel")}>
                  {bot.skills.map((s) => (
                    <li key={s}>{k(`skill${s}`)}</li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
