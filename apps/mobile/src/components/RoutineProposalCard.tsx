// #98 (HM-CHAT-01): a routine a bot proposed for itself, in its chat. A card the app draws from the offer, not a message.
// Its labels are code's words; the instruction the model wrote sits quoted under "Qué hará", and the rule is code's
// reading of the words for when, said back with around when it first runs (#83). Create stores it (one use of the
// offer); Edit opens the bot's routines with the words in the field. A card drafted after the bot read other people's
// text says so and offers only Review (#80 point 6, ruling R6): nothing is saved until the user confirms the words on
// the edit screen.
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import type { RoutineProposalView, RoutineRefusal } from "@hermit/runtime";
import { formatRoutineStatus } from "@hermit/core/routine-parse";
import { useHermit } from "../hermit-context";
import { quoted } from "../format";
import { currentLocale, t } from "../i18n";
import { routineRefusalKey } from "../routine-view";
import { s } from "../theme";
import { usePalette } from "../use-palette";
import { phoneZone } from "./RoutineParts";
import { Icon } from "./Icon";
import { Btn, Card, Note, T } from "./kit";

type Result = { kind: "idle" } | { kind: "busy" } | { kind: "created" } | { kind: "refused"; reason: RoutineRefusal };

/** The rule as code read it, and around when it first runs. */
export const proposalLine = (p: RoutineProposalView, language: "es-419" | "en", timeZone: string) =>
  formatRoutineStatus({ rule: p.rule, nextAt: p.nextAt, timeZone, language, t });

export function RoutineProposalCard({ proposal }: { proposal: RoutineProposalView }) {
  const p = usePalette();
  const router = useRouter();
  const { status } = useHermit();
  const hermit = status.kind === "ready" ? status.hermit : undefined;
  const [result, setResult] = useState<Result>({ kind: "idle" });
  const line = proposalLine(proposal, currentLocale(), phoneZone());

  const create = async () => {
    if (!hermit) return;
    setResult({ kind: "busy" });
    try {
      const r = await hermit.bots.createRoutine(proposal.offerId);
      setResult(r.kind === "done" ? { kind: "created" } : { kind: "refused", reason: r.reason });
    } catch {
      setResult({ kind: "refused", reason: "not_found" });
    }
  };
  const routines = (offer?: string) => router.push({ pathname: "/bot-settings", params: { bot: proposal.botId, ...(offer ? { routineOffer: offer } : {}) } });

  return (
    <Card tone={proposal.tainted ? "amber" : undefined} style={{ alignSelf: "stretch", gap: s.md }}>
      <View accessible accessibilityLabel={t("HM-CHAT-01.routine.a11y", { words: proposal.words })} style={{ flexDirection: "row", alignItems: "center", gap: s.sm }}>
        <Icon name="history" size={20} color={p.accent} />
        <T v="footnoteStrong" color="soft" role="header">{t("HM-CHAT-01.routine.kicker")}</T>
      </View>

      <View style={{ gap: 2 }}>
        <T v="footnoteStrong" color="soft">{t("HM-CHAT-01.routine.instruction")}</T>
        <T v="body" lines={5}>{quoted(proposal.instruction)}</T>
      </View>
      <View style={{ gap: 2 }}>
        <T v="footnoteStrong" color="soft">{t("HM-CHAT-01.routine.when")}</T>
        <T v="small">{line}</T>
      </View>

      {proposal.tainted ? <Note icon="triangle-alert" tone="amber" textColor="text" text={t("HM-CHAT-01.routine.tainted")} /> : null}
      {result.kind === "refused" ? <Note icon="circle-alert" tone="coral" textColor="text" text={t(routineRefusalKey(result.reason))} /> : null}

      {result.kind === "created" ? (
        <View style={{ gap: s.xs }}>
          <Note icon="circle-check" text={t("HM-CHAT-01.routine.created")} />
          <Btn label={t("HM-CHAT-01.routine.open")} kind="secondary" small onPress={() => routines()} />
        </View>
      ) : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s.sm }}>
          {proposal.tainted ? null : <Btn label={t("HM-CHAT-01.routine.create")} icon="check" small busy={result.kind === "busy"} disabled={result.kind === "refused" && result.reason === "offer_gone"} onPress={() => void create()} />}
          <Btn label={t(proposal.tainted ? "HM-CHAT-01.routine.review" : "HM-CHAT-01.routine.edit")} icon="pen-line" kind={proposal.tainted ? "primary" : "secondary"} small disabled={result.kind === "busy"} onPress={() => routines(proposal.offerId)} />
        </View>
      )}
    </Card>
  );
}
