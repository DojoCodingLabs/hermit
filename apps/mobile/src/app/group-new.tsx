// HM-BOT-05, the member picker (#95): "New group" from the roster's create action. Pick 2 to 6 bots, Hermit included or
// not, each row a checkbox with the bot's face; the name is optional (the members' names stand in for it). Create opens
// the group's chat in place of this screen.
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import type { Bot } from "@hermit/core";
import { BotAvatar } from "../components/BotAvatar";
import { Icon } from "../components/Icon";
import { Btn, Failed, Footer, Group, Input, Label, Loading, Note, Page, T } from "../components/kit";
import { canCreate } from "../group-view";
import { useHermit } from "../hermit-context";
import { t } from "../i18n";
import { s } from "../theme";
import { usePalette } from "../use-palette";

export default function NewGroupScreen() {
  const p = usePalette();
  const router = useRouter();
  const { status } = useHermit();
  const hermit = status.kind === "ready" ? status.hermit : undefined;
  const [bots, setBots] = useState<Bot[] | "error">();
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    if (!hermit) return;
    void hermit.bots.roster().then((r) => setBots([...r.rows, ...r.hidden].map((row) => row.bot)), () => setBots("error"));
  }, [hermit]);

  const toggle = (id: string) => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : now.length >= 6 ? now : [...now, id]));
  const create = async () => {
    if (!hermit || !canCreate(picked.length) || busy) return;
    setBusy(true);
    setRefused(false);
    try {
      const r = await hermit.groups.create({ name, botIds: picked });
      if (r.kind === "done") router.replace({ pathname: "/group", params: { id: r.group.id } });
      else setRefused(true);
    } catch {
      setRefused(true);
    } finally {
      setBusy(false);
    }
  };

  const footer = (
    <Footer>
      {refused ? <View accessibilityLiveRegion="polite" style={{ width: "100%", marginBottom: s.md }}><Note icon="circle-alert" tone="amber" textColor="text" text={t("HM-BOT-05.refused")} /></View> : null}
      <Btn label={t("HM-BOT-05.create")} full disabled={!canCreate(picked.length)} busy={busy} onPress={() => void create()} />
    </Footer>
  );

  if (!bots) return <Page title={t("HM-BOT-05.new")}><Loading text={t("HM-BOT-01.loading")} /></Page>;
  if (bots === "error") return <Page title={t("HM-BOT-05.new")}><Failed text={t("HM-BOT-01.failed")} /></Page>;
  return (
    <Page title={t("HM-BOT-05.new")} footer={footer}>
      <Input label={t("HM-BOT-05.nameLabel")} hint={t("HM-BOT-05.nameHint")} value={name} onChange={setName} field={{ maxLength: 40, autoCapitalize: "sentences" }} />
      <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }}>
        <Label>{t("HM-BOT-05.pick")}</Label>
        <T v="footnote" color="soft" tabular live="polite">{t("HM-BOT-05.picked", { count: String(picked.length) })}</T>
      </View>
      <Group>
        {bots.map((b) => {
          const on = picked.includes(b.id);
          const full = !on && picked.length >= 6;
          return (
            <Pressable
              key={b.id}
              onPress={() => toggle(b.id)}
              disabled={full}
              accessibilityRole="checkbox"
              accessibilityLabel={b.name}
              accessibilityState={{ checked: on, disabled: full }}
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: s.md, minHeight: 56, paddingVertical: s.sm, paddingHorizontal: s.lg, backgroundColor: pressed ? p.pressed : "transparent", opacity: full ? 0.5 : 1 })}
            >
              <BotAvatar bot={b} size={36} dark={p.dark} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <T v="bodyStrong" lines={1}>{b.name}</T>
                {b.role ? <T v="small" color="soft" lines={1}>{b.role}</T> : null}
              </View>
              <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: on ? p.accent : p.outline, backgroundColor: on ? p.accent : "transparent", alignItems: "center", justifyContent: "center" }}>
                {on ? <Icon name="check" size={16} color={p.onAccent} strokeWidth={2.5} fixed /> : null}
              </View>
            </Pressable>
          );
        })}
      </Group>
    </Page>
  );
}
