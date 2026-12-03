// HM-BOT-02's result cards (#94, decided in #82). In the chat of the bot that asked: a card per result with code's facts
// only (the bot, the time, the status, a count). Open goes to the bot's own chat, where its words are; Read asks Hermit
// about it in an answer-only turn, whose answer shows here once, quoted and marked as drawn from that result, while the
// chat keeps only code's line. In the bot's own chat: the results it wrote for others, quoted, with code's mark under
// them, never as a message of the chat.
import { View } from "react-native";
import type { PostedResultView } from "@hermit/runtime";
import { currentLocale, t } from "../i18n";
import { answerLines, postedLines, resultCardLines, type ResultCardView } from "../result-card-view";
import { s } from "../theme";
import { usePalette } from "../use-palette";
import { Icon } from "./Icon";
import { Btn, Card, Note, T } from "./kit";

export function ResultCards({ cards, posted, answer, busy, note, disabled, onOpen, onRead, onDismiss }: {
  cards: readonly ResultCardView[];
  posted: readonly PostedResultView[];
  /** The answer the last read drew from a result, shown once. */
  answer?: { answer: string; from: string };
  /** The card being read. */
  busy?: string;
  /** Code's line when a read was refused or failed. */
  note?: string;
  disabled?: boolean;
  onOpen(botId: string): void;
  onRead(id: string): void;
  onDismiss(id: string): void;
}) {
  const p = usePalette();
  if (!cards.length && !posted.length && !note && !answer) return null;
  const now = Date.now();
  const locale = currentLocale();
  const read = answer ? answerLines(answer, t) : undefined;
  return (
    <View style={{ gap: s.md, marginTop: s.md }}>
      {read ? (
        <Card style={{ gap: s.sm }}>
          <T v="body" lines={12} selectable>{read.text}</T>
          <Note icon="info" text={read.marked} />
        </Card>
      ) : null}
      {posted.map((r) => {
        const lines = postedLines(r, t, now, locale);
        return (
          <Card key={`posted-${r.id}`} style={{ gap: s.sm }}>
            <T v="footnoteStrong" color="soft" role="header">{lines.to}</T>
            <T v="body" lines={8} selectable>{lines.text}</T>
            <Note icon="info" text={lines.marked} />
          </Card>
        );
      })}
      {cards.map((c) => {
        const lines = resultCardLines(c, t, now, locale);
        return (
          <Card key={c.id} style={{ gap: s.sm }}>
            <View accessible accessibilityLabel={[lines.title, lines.at, lines.status].join(". ")} style={{ flexDirection: "row", alignItems: "flex-start", gap: s.md }}>
              <Icon name={c.status === "failed" ? "circle-x" : "circle-check"} size={22} color={c.status === "failed" ? p.coral : p.accent} />
              <View style={{ flex: 1, gap: 2 }}>
                <T v="bodyStrong">{lines.title}</T>
                <T v="small" color="soft">{lines.at}</T>
                <T v="small">{lines.status}</T>
              </View>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s.sm }}>
              {lines.read ? <Btn label={lines.read} small busy={busy === c.id} disabled={disabled || (busy !== undefined && busy !== c.id)} onPress={() => onRead(c.id)} /> : null}
              <Btn label={lines.open} kind="secondary" small disabled={busy !== undefined} onPress={() => onOpen(c.fromBotId)} />
              <Btn label={lines.dismiss} kind="text" small disabled={busy !== undefined} onPress={() => onDismiss(c.id)} />
            </View>
          </Card>
        );
      })}
      {note ? <Note icon="circle-alert" tone="coral" textColor="text" text={note} /> : null}
    </View>
  );
}
