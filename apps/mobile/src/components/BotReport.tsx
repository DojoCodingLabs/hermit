// #100 (spec 6.7, 6.8, decided in #82): Hermit's report on its bots, under today's answer in Hermit's chat, and the offer of
// a bot. A card the app draws in code's words: each bot with news (counts, times and states), one line for the quiet ones,
// and the quarantined reader's summary quoted with code's mark under it. The bots' words stay in their own chats, one tap
// away. A check-in offers Keep and Pause; it never creates or runs anything on its own. The chat keeps only code's line.
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import type { BotReportView } from "@hermit/runtime";
import { useHermit } from "../hermit-context";
import { currentLocale, t } from "../i18n";
import { offerLines, reportLines, type NewsSectionLines } from "../report-view";
import { s } from "../theme";
import { usePalette } from "../use-palette";
import { Icon } from "./Icon";
import { Btn, Card, Note, T } from "./kit";

type Answer = "busy" | "kept" | "paused" | "failed";

/** One bot's news, with its check-in's answers while it waits. Shared with HM-NIGHT-02. */
export function NewsSection({ section, name, quote, onOpen }: { section: NewsSectionLines; name: string; quote?: string; onOpen(botId: string): void }) {
  const p = usePalette();
  const { status } = useHermit();
  const hermit = status.kind === "ready" ? status.hermit : undefined;
  const [answer, setAnswer] = useState<Answer>();
  const answerWith = async (how: "keep" | "pause") => {
    if (!hermit) return;
    setAnswer("busy");
    try {
      const done = how === "keep" ? await hermit.checkIns.keep(section.botId) : await hermit.checkIns.pause(section.botId);
      setAnswer(done ? (how === "keep" ? "kept" : "paused") : "failed");
    } catch {
      setAnswer("failed");
    }
  };
  return (
    <View style={{ gap: s.sm }}>
      <View accessible accessibilityLabel={[section.head, ...section.lines].join(". ")} style={{ flexDirection: "row", gap: s.md, alignItems: "flex-start" }}>
        <View style={{ paddingTop: 2 }}><Icon name="circle-dot" size={20} color={p.accent} /></View>
        <View style={{ flex: 1, gap: 2 }}>
          <T v="bodyStrong">{section.head}</T>
          {section.lines.map((line, i) => <T key={i} v="small" color="soft">{line}</T>)}
          {quote ? <T v="small" lines={3} selectable>{quote}</T> : null}
        </View>
      </View>
      {section.checkIn && answer !== "kept" && answer !== "paused" ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s.sm }}>
          <Btn label={section.checkIn.keep} small busy={answer === "busy"} disabled={answer === "busy" || !hermit} onPress={() => void answerWith("keep")} />
          <Btn label={section.checkIn.pause} kind="secondary" small disabled={answer === "busy" || !hermit} onPress={() => void answerWith("pause")} />
        </View>
      ) : null}
      {answer === "kept" ? <Note icon="circle-check" text={t("HM-CHAT-01.checkin.kept", { name })} /> : null}
      {answer === "paused" ? <Note icon="circle-pause" text={t("HM-CHAT-01.checkin.paused", { name })} /> : null}
      <View style={{ flexDirection: "row" }}>
        <Btn label={section.open} kind="text" small onPress={() => onOpen(section.botId)} />
      </View>
    </View>
  );
}

export function BotReport({ report }: { report: BotReportView }) {
  const router = useRouter();
  const v = reportLines(report, t, Date.now(), currentLocale());
  const open = (bot: string) => router.push({ pathname: "/chat", params: { bot } });
  return (
    <Card style={{ alignSelf: "stretch", gap: s.md }}>
      <T v="footnoteStrong" color="soft" role="header">{v.title}</T>
      {v.sections.map((x, i) => <NewsSection key={x.botId} section={x} name={report.news[i]!.name} onOpen={open} />)}
      {v.quiet ? <T v="small" color="soft">{v.quiet}</T> : null}
      {v.summary ? (
        <View style={{ gap: s.sm }}>
          <T v="body" lines={8} selectable>{v.summary.text}</T>
          <Note icon="info" text={v.summary.marked} />
        </View>
      ) : null}
    </Card>
  );
}

/** The offer of a bot: Yes opens the new bot form with the request's schedule; No, thanks keeps it from coming back. */
export function BotOffer({ words }: { words: string }) {
  const router = useRouter();
  const { status } = useHermit();
  const hermit = status.kind === "ready" ? status.hermit : undefined;
  const [gone, setGone] = useState(false);
  if (gone) return null;
  const v = offerLines(t);
  return (
    <Card tone="hermit" style={{ alignSelf: "stretch", gap: s.md }}>
      <T v="body">{v.text}</T>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s.sm }}>
        <Btn label={v.yes} small onPress={() => router.push({ pathname: "/bot-new", params: { routine: words } })} />
        <Btn
          label={v.no}
          kind="secondary"
          small
          disabled={!hermit}
          onPress={() => {
            setGone(true);
            void hermit?.offers.noThanks("bot").catch(() => {});
          }}
        />
      </View>
    </Card>
  );
}
