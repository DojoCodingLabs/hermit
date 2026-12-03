// HM-BOT-02's cards (#92): what a bot couldn't do alone waits here, under its chat, as cards the app draws, never a
// sheet, so two bots never fight over the sheet (spec 6.6). A suggestion is amber ("needs you"): Review opens the normal
// approval sheet, Dismiss closes it. A money or login note has no button that pays or logs in; tapping it opens a new
// chat with the bot, where you ask in your own words (Q206). Every word is code's (cardLine).
import { Pressable, View } from "react-native";
import type { BotCardView } from "@hermit/runtime";
import { cardLine } from "../bot-card-view";
import { t } from "../i18n";
import { s } from "../theme";
import { usePalette } from "../use-palette";
import { Icon } from "./Icon";
import { Badge, Btn, Card, Note, T } from "./kit";

export function BotCards({ cards, name, busy, note, onReview, onDismiss, onOpenNote }: {
  cards: readonly BotCardView[];
  name: string;
  /** The card whose sheet is open, if any: every card waits for it. */
  busy?: string;
  /** What Review said, in code's words. */
  note?: string;
  onReview(id: string): void;
  onDismiss(id: string): void;
  onOpenNote(id: string): void;
}) {
  const p = usePalette();
  if (!cards.length && !note) return null;
  return (
    <View style={{ gap: s.sm, marginTop: s.lg }}>
      {cards.map((card) => {
        const line = cardLine(card, name);
        if (line.kind === "note") {
          const text = t(line.textKey, line.vars);
          return (
            <Pressable key={line.id} onPress={() => onOpenNote(line.id)} accessibilityRole="button" accessibilityLabel={text} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
              <Card tone="amber">
                <View style={{ flexDirection: "row", alignItems: "center", gap: s.md }}>
                  <Icon name={line.icon} size={22} color={p.amber} />
                  <T v="body" style={{ flex: 1 }}>{text}</T>
                  <Icon name="chevron-right" size={20} color={p.textSoft} />
                </View>
              </Card>
            </Pressable>
          );
        }
        return (
          <Card key={line.id} tone="amber">
            <View style={{ gap: s.sm }}>
              <T v="footnoteStrong" color="soft" role="header">{t(line.titleKey, line.vars)}</T>
              <T v="bodyStrong">{t(line.skillKey)}</T>
              <T v="small" color="soft">{t(line.whyKey)}</T>
              {line.tainted ? <Badge label={t("HM-BOT-02.suggestion.tainted")} tone="amber" /> : null}
              <View style={{ flexDirection: "row", gap: s.sm, marginTop: s.xs }}>
                <Btn label={t(line.reviewKey)} kind="amber" icon="fingerprint" small busy={busy === line.id} disabled={busy !== undefined} onPress={() => onReview(line.id)} />
                <Btn label={t(line.dismissKey)} kind="text" small disabled={busy !== undefined} onPress={() => onDismiss(line.id)} />
              </View>
            </View>
          </Card>
        );
      })}
      {note ? <Note icon="circle-alert" tone="coral" textColor="text" text={note} /> : null}
    </View>
  );
}
