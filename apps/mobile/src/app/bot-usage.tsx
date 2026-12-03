// HM-SET-01, usage by bot (#101, spec 6.7 and 7, #81 point 9): each bot's model time today and over the last 7 days,
// chat apart from background, all measured on this phone and kept in its database (`bot_days`, erased by Delete
// everything). Battery shows only once a real phone measured it, as an estimate naming that phone; until then the screen
// says so in words and shows no battery number. Nothing here is sent or offered to be sent.
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import type { BotUsageView } from "@hermit/runtime";
import { BotAvatar } from "../components/BotAvatar";
import { Group, Note, Page, Row, T } from "../components/kit";
import { useHermit } from "../hermit-context";
import { t } from "../i18n";
import { s } from "../theme";
import { usePalette } from "../use-palette";
import { usageLines } from "../bot-usage-view";

export default function BotUsage() {
  const p = usePalette();
  const { status } = useHermit();
  const hermit = status.kind === "ready" ? status.hermit : undefined;
  const [view, setView] = useState<BotUsageView>();
  const [failed, setFailed] = useState(false);
  useFocusEffect(useCallback(() => {
    if (!hermit) return;
    setFailed(false);
    void hermit.botUsage().then(setView, () => setFailed(true));
  }, [hermit]));

  return (
    <Page title={t("HM-SET-01.botUsage")} subtitle={<T v="body" color="soft">{t("HM-SET-01.botUsageHow")}</T>}>
      {failed ? <View accessibilityLiveRegion="polite"><Note icon="circle-alert" tone="coral" text={t("HM-SET-01.botUsageFailed")} textColor="text" /></View> : null}
      {view ? (
        <Group lead="avatar">
          {view.rows.map((row) => {
            const lines = usageLines(row, t, view.battery);
            return (
              <Row
                key={row.botId}
                top
                leading={<BotAvatar bot={row} size={40} dark={p.dark} />}
                title={row.name}
                sub={
                  <View style={{ gap: 2 }} accessible accessibilityLabel={[row.name, ...lines].join(", ")}>
                    {lines.map((line, i) => <T key={i} v="small" color={i === 0 ? "text" : "soft"} tabular>{line}</T>)}
                  </View>
                }
              />
            );
          })}
        </Group>
      ) : null}
      <View style={{ marginTop: s.lg, paddingHorizontal: s.lg }}>
        <Note
          icon="smartphone"
          text={view?.battery ? t("HM-SET-01.botUsageBatteryFrom", { phone: view.battery.phone }) : t("HM-SET-01.botUsageBatteryNone")}
        />
      </View>
    </Page>
  );
}
