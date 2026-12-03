// HM-BOT-02's folded handoffs (#93, spec 6.3 and 6.9). Each chain of handoffs this bot is in is one quiet line in its
// chat, all in code's words: the other bot, how many messages, the state, the time. TalkBack reads it as one item. A tap
// opens the chain in a sheet: each message under the bot that wrote it, quoted, another bot's marked as that bot's and
// never as the user's order. Nothing here is a message of the chat, and none of it reaches the model.
import { useRef } from "react";
import { Pressable, View } from "react-native";
import type { HandoffFoldState, HandoffFoldView, HandoffThreadView } from "@hermit/runtime";
import { foldLine, threadLines } from "../handoff-fold-view";
import { currentLocale, t } from "../i18n";
import { radius, s } from "../theme";
import { usePalette } from "../use-palette";
import { Icon, type IconName } from "./Icon";
import { Btn, Note, T } from "./kit";
import { SheetModal } from "./Sheet";

const STATE_ICON: Readonly<Record<HandoffFoldState, IconName>> = {
  working: "circle-dot",
  done: "circle-check",
  failed: "circle-x",
  waiting: "circle-pause",
};

export function HandoffFolds({ folds, onOpen }: { folds: readonly HandoffFoldView[]; onOpen(id: string): void }) {
  const p = usePalette();
  if (!folds.length) return null;
  const now = Date.now();
  const locale = currentLocale();
  const tone: Record<HandoffFoldState, string> = { working: p.accent, done: p.mark, failed: p.coral, waiting: p.amber };
  return (
    <View style={{ gap: s.xs, marginTop: s.md }}>
      {folds.map((f) => {
        const line = foldLine(f, t, now, locale);
        return (
          <Pressable
            key={f.id}
            onPress={() => onOpen(f.id)}
            accessible
            accessibilityRole="button"
            accessibilityLabel={line.a11y}
            style={({ pressed }) => ({
              flexDirection: "row", alignItems: "center", gap: s.md, minHeight: 48, paddingVertical: s.sm, paddingHorizontal: s.md,
              borderRadius: radius.field, backgroundColor: pressed ? p.pressed : p.sunken,
            })}
          >
            <Icon name={STATE_ICON[f.state]} size={20} color={tone[f.state]} />
            <View style={{ flex: 1, gap: 2 }}>
              <T v="footnoteStrong">{line.title}</T>
              <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: s.sm }}>
                <T v="small" color="soft">{line.status}</T>
                <T v="small" color="soft">{line.at}</T>
              </View>
            </View>
            <Icon name="chevron-right" size={20} color={p.textSoft} />
          </Pressable>
        );
      })}
    </View>
  );
}

/** The chain, opened. */
export function HandoffThreadSheet({ thread, onClose }: { thread: HandoffThreadView | undefined; onClose(): void }) {
  // The last chain shown stays drawn while the sheet sinks away.
  const last = useRef(thread);
  if (thread) last.current = thread;
  const shown = thread ?? last.current;
  const lines = shown ? threadLines(shown, t, Date.now(), currentLocale()) : undefined;
  return (
    <SheetModal visible={thread !== undefined} onClose={onClose} dismissable footer={<Btn label={t("common.close")} kind="secondary" full onPress={onClose} />}>
      {lines ? (
        <View style={{ gap: s.lg }}>
          <T v="title" role="header">{lines.title}</T>
          {lines.messages.map((m) => (
            <View key={m.id} style={{ gap: s.xs }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: s.sm }}>
                <T v="footnoteStrong" color="soft">{m.by}</T>
                <T v="footnote" color="soft">{m.at}</T>
              </View>
              <T v="body" selectable>{m.text}</T>
              {m.marked ? <Note icon="info" text={m.marked} /> : null}
            </View>
          ))}
        </View>
      ) : null}
    </SheetModal>
  );
}
