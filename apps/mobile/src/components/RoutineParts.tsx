// HM-BOT-03 and HM-BOT-04's routines (#97): typing one and seeing it read back before it is saved, a saved one with its
// line said back, its Active switch, Test and its runs, and the runs in a sheet. Every word is code's (routine-view).
import { useState } from "react";
import { View } from "react-native";
import type { RoutineRun } from "@hermit/core";
import type { RoutinePreview, RoutineView } from "@hermit/runtime";
import { Btn, Chip, Group, Input, Note, Row, T, Toggle } from "./kit";
import { SheetModal } from "./Sheet";
import { Icon } from "./Icon";
import { when } from "../format";
import { currentLocale, t } from "../i18n";
import { previewLine, routineLine, runLine } from "../routine-view";
import { s } from "../theme";
import { usePalette } from "../use-palette";

/** The phone's zone: rules are local wall-clock time (#83 point 4). */
export const phoneZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * The words field and, as soon as there are words, how code read them: the rule and around when it runs next, or that
 * it didn't get when. Save is on only for words it read.
 */
export function RoutineComposer({ preview, onSave, busy, full, initial }: {
  preview(words: string): RoutinePreview;
  /** True when it was saved: the field empties for the next one. */
  onSave(words: string): boolean | Promise<boolean>;
  busy?: boolean;
  /** At the 50 a bot may have: nothing more is added. */
  full?: boolean;
  /** #98: the words of a routine the bot proposed, from its card's Edit. */
  initial?: string;
}) {
  const p = usePalette();
  const [words, setWords] = useState(initial ?? "");
  const typed = words.trim() !== "";
  const read = typed ? preview(words) : undefined;
  const save = async () => {
    if (await onSave(words)) setWords("");
  };
  if (full) return <Note icon="info" text={t("HM-BOT-04.routineLimit")} />;
  return (
    <View style={{ gap: s.md }}>
      <Input
        label={t("HM-BOT-04.routineWords")}
        hint={t("HM-BOT-04.routineHint")}
        value={words}
        onChange={setWords}
        invalid={read?.kind === "refused"}
        field={{ multiline: true, autoCapitalize: "sentences", autoCorrect: true }}
      />
      {read?.kind === "ok" ? (
        <View style={{ gap: 2, paddingHorizontal: s.lg }} accessibilityLiveRegion="polite">
          <T v="footnoteStrong" color="soft">{t("HM-BOT-04.routineSaysBack")}</T>
          <T v="small">{previewLine(read, t, currentLocale(), phoneZone())}</T>
        </View>
      ) : read?.kind === "refused" ? (
        <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ flexDirection: "row", gap: s.sm, alignItems: "flex-start", paddingHorizontal: s.lg }}>
          <Icon name="circle-alert" size={20} color={p.coral} />
          <T v="small" style={{ flex: 1 }}>{previewLine(read, t, currentLocale(), phoneZone())}</T>
        </View>
      ) : null}
      <Btn label={t("HM-BOT-04.routineSave")} kind="secondary" icon="plus" full disabled={read?.kind !== "ok"} busy={!!busy} onPress={() => void save()} />
    </View>
  );
}

/** One saved routine: its words, the line said back, the Active switch, and Test, its runs and Remove under it. */
export function RoutineRow({ routine, onActive, onTest, onRuns, onRemove, testing, busy }: {
  routine: RoutineView;
  onActive(next: boolean): void;
  onTest(): void;
  onRuns(): void;
  onRemove(): void;
  /** This routine's Test is running. */
  testing?: boolean;
  busy?: boolean;
}) {
  const line = routineLine(routine, t, currentLocale(), phoneZone());
  return (
    <Row
      top
      title={<T v="body" lines={4}>{routine.words}</T>}
      sub={
        <View style={{ gap: s.xs }}>
          <T v="small" color="soft">{line}</T>
          {routine.pausedReason === "idle" ? <T v="small" color="amber">{t("HM-BOT-04.routinePausedIdle")}</T> : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: s.sm, marginLeft: -s.md }}>
            <Btn label={t(testing ? "HM-BOT-04.routineTesting" : "HM-BOT-04.routineTest")} kind="text" icon="play" small busy={!!testing} disabled={busy} onPress={onTest} />
            <Btn label={t("HM-BOT-04.routineHistory")} kind="text" icon="history" small disabled={busy} onPress={onRuns} />
            <Btn label={t("HM-BOT-04.routineRemove")} kind="text" icon="trash-2" small disabled={busy} onPress={onRemove} />
          </View>
        </View>
      }
      trailing={<Toggle on={routine.active} label={`${t("HM-BOT-04.routineActive")}: ${routine.words}`} disabled={busy} onChange={onActive} />}
      a11y={`${routine.words}. ${line}`}
    />
  );
}

/** A routine typed on HM-BOT-03, kept until Create: its words and the rule read back, and a way to take it out. */
export function DraftRoutineRow({ words, line, onRemove }: { words: string; line: string; onRemove(): void }) {
  return (
    <Row
      top
      title={<T v="body" lines={4}>{words}</T>}
      sub={
        <View style={{ gap: s.xs }}>
          <T v="small" color="soft">{line}</T>
          <View style={{ flexDirection: "row", marginLeft: -s.md }}>
            <Btn label={t("HM-BOT-04.routineRemove")} kind="text" icon="trash-2" small onPress={onRemove} />
          </View>
        </View>
      }
      a11y={`${words}. ${line}`}
    />
  );
}

/** The latest 20 runs, newest first: how each went (a failure says why), when, and whether it was a test. */
export function RunsSheet({ visible, words, runs, onClose }: { visible: boolean; words: string; runs: RoutineRun[]; onClose(): void }) {
  const now = Date.now();
  return (
    <SheetModal visible={visible} onClose={onClose} dismissable footer={<Btn label={t("common.close")} kind="secondary" full onPress={onClose} />}>
      <T v="title" role="header">{t("HM-BOT-04.routineHistory")}</T>
      <T v="small" color="soft" lines={2} style={{ marginBottom: s.md }}>{words}</T>
      {runs.length === 0 ? (
        <T v="body" color="soft">{t("HM-BOT-04.routineHistoryEmpty")}</T>
      ) : (
        <Group>
          {runs.map((run) => {
            const line = runLine(run, t);
            const at = when(run.startedAt, now, currentLocale());
            const failed = run.state === "failed";
            return (
              <Row
                key={run.id}
                icon={run.state === "running" ? "loader-circle" : failed ? "circle-alert" : "check"}
                iconColor={failed ? "coral" : run.state === "running" ? "amber" : "mark"}
                title={<T v="bodyStrong" color={failed ? "coral" : undefined}>{line.state}</T>}
                sub={
                  <View style={{ flexDirection: "row", alignItems: "center", gap: s.sm, flexWrap: "wrap" }}>
                    <T v="footnote" color="soft">{t(at.key, at.vars)}</T>
                    {line.test ? <Chip label={t("HM-BOT-04.routineTestMark")} tone="hermit" /> : null}
                  </View>
                }
                a11y={[line.state, t(at.key, at.vars), line.test ? t("HM-BOT-04.routineTestMark") : ""].filter(Boolean).join(", ")}
              />
            );
          })}
        </Group>
      )}
    </SheetModal>
  );
}
