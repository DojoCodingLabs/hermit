// HM-BOT-05 (#95, spec 6.1 and 6.9): a group chat, the user and 2 to 6 bots (/group?id=<groupId>). The bar shows the
// members' faces and "Group: {name}"; `@` offers the members' names. The user's words go right, each member's answer
// left under its face and name, and code's lines (who wasn't asked, an OK waiting in a bot's chat) as quiet rows. No
// cards and no sheets here: what needs the user's OK waits in that bot's own chat. A message runs on if the screen is
// left (EC-BOT-11); coming back reads the chat again.
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Bot } from "@hermit/core";
import type { GroupEntry, GroupView } from "@hermit/runtime";
import { BotAvatar } from "../components/BotAvatar";
import { GroupFaces } from "../components/GroupFaces";
import { Icon } from "../components/Icon";
import { Group, IconBtn, Note, Row, T, typeStyle } from "../components/kit";
import { SheetModal } from "../components/Sheet";
import { ReplyText } from "../components/ReplyText";
import { afterRemove, applyMention, lineCopy, mentionSuggestions } from "../group-view";
import { useHermit } from "../hermit-context";
import { t } from "../i18n";
import { replyBlocks } from "@hermit/runtime";
import { radius, s, shadow } from "../theme";
import { usePalette } from "../use-palette";

type Face = Pick<Bot, "id" | "primary" | "look" | "name">;

export default function GroupRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return typeof id === "string" && id ? <GroupChat key={id} id={id} /> : <Redirect href="/" />;
}

function GroupChat({ id }: { id: string }) {
  const p = usePalette();
  const router = useRouter();
  const { status } = useHermit();
  const hermit = status.kind === "ready" ? status.hermit : undefined;
  const [group, setGroup] = useState<GroupView>();
  const [gone, setGone] = useState(false);
  const [entries, setEntries] = useState<GroupEntry[]>([]);
  const [draft, setDraft] = useState("");
  const [answering, setAnswering] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [removeNote, setRemoveNote] = useState<string>();
  const list = useRef<FlatList<GroupEntry>>(null);

  const load = useCallback(async () => {
    if (!hermit) return;
    const g = await hermit.groups.get(id);
    if (!g) return setGone(true);
    setGroup(g);
    setEntries(await hermit.groups.transcript(id));
  }, [hermit, id]);
  // Back from a bot's chat or settings, or after leaving mid-message: the chat and its members are read again.
  useFocusEffect(useCallback(() => void load().catch(() => {}), [load]));

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!hermit || !text || busy || !group || group.tooFew) return;
    setDraft("");
    setBusy(true);
    setEntries((now) => [...now, { kind: "user", text, at: Date.now() }]);
    try {
      await hermit.groups.send(id, text, { onEvent: (e) => setAnswering(e.botId) });
    } catch {
      // The chat read again says what was kept.
    } finally {
      setAnswering(undefined);
      setBusy(false);
      await load().catch(() => {});
    }
  }, [hermit, draft, busy, group, id, load]);

  const remove = useCallback(() => {
    if (!hermit || !group) return;
    Alert.alert(t("HM-BOT-05.delete"), t("HM-BOT-05.deleteBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("HM-BOT-05.delete"), style: "destructive", onPress: () => {
        setRemoveNote(undefined);
        void hermit.groups.remove(group.id).then(
          (removed) => {
            const next = afterRemove(removed);
            if (next.kind === "back") router.back();
            else setRemoveNote(t(next.key));
          },
          () => setRemoveNote(t("HM-BOT-01.changeFailed")),
        );
      } },
    ]);
  }, [hermit, group, router]);

  if (gone) return <Redirect href="/" />;
  const members = group?.members ?? [];
  const nameOf = (botId: string) => members.find((m) => m.id === botId)?.name;
  const faceOf = (botId: string) => members.find((m) => m.id === botId);
  const suggestions = group && !group.tooFew ? mentionSuggestions(draft, members) : [];
  const who = answering ? nameOf(answering) : undefined;
  const closed = !group || group.tooFew;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.canvas }}>
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingHorizontal: s.xs, gap: s.sm }}>
        <IconBtn icon="arrow-left" label={t("common.back")} onPress={() => router.back()} />
        <GroupFaces members={members.slice(0, 6)} size={28} dark={p.dark} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T v="bodyStrong" lines={1} role="header">{group ? t("HM-BOT-05.title", { name: group.name }) : ""}</T>
          {who ? <T v="footnote" color="soft" lines={1} live="polite">{t("HM-BOT-05.answering", { name: who })}</T> : null}
        </View>
        <IconBtn icon="menu" label={t("HM-CHAT-01.menuA11y")} onPress={() => setMenuOpen(true)} />
      </View>

      <FlatList
        ref={list}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: s.gutter, paddingTop: s.sm, paddingBottom: s.lg, flexGrow: 1, justifyContent: "flex-end" }}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
        data={entries}
        keyExtractor={(e, i) => `${e.kind}-${e.at}-${i}`}
        renderItem={({ item, index }) => {
          const prev = entries[index - 1];
          const sameSpeaker = prev && prev.kind === item.kind && (item.kind !== "reply" || (prev.kind === "reply" && prev.botId === item.botId));
          return <View style={{ marginTop: index === 0 ? 0 : sameSpeaker ? 3 : s.lg }}><Entry entry={item} face={item.kind === "reply" ? faceOf(item.botId) : undefined} named={!sameSpeaker} nameOf={nameOf} /></View>;
        }}
        ListEmptyComponent={group ? (
          <View style={{ flexGrow: 1, justifyContent: "center", alignItems: "center", gap: s.md, paddingHorizontal: s.lg }}>
            <GroupFaces members={members} size={56} dark={p.dark} />
            <T v="title" role="header" center>{group.name}</T>
            <T v="small" color="soft" center style={{ maxWidth: 320 }}>{t("HM-BOT-05.empty")}</T>
          </View>
        ) : undefined}
        ListFooterComponent={busy ? (
          <View style={{ flexDirection: "row", gap: s.sm, alignItems: "center", marginTop: s.lg }}>
            <ActivityIndicator size="small" color={p.accent} />
            {who ? <T v="small" color="soft">{t("HM-BOT-05.answering", { name: who })}</T> : null}
          </View>
        ) : undefined}
      />

      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={{ paddingHorizontal: s.md, paddingTop: s.sm, paddingBottom: s.md, gap: s.sm }}>
          {removeNote ? <View accessibilityLiveRegion="polite"><Note icon="circle-alert" tone="amber" textColor="text" text={removeNote} /></View> : null}
          {group?.tooFew ? <Note icon="circle-alert" tone="amber" textColor="text" text={t("HM-BOT-05.tooFew")} /> : null}
          {suggestions.length ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s.sm }}>
              {suggestions.map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => setDraft((d) => applyMention(d, m.name))}
                  accessibilityRole="button"
                  accessibilityLabel={t("HM-BOT-05.mention", { name: m.name })}
                  style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: s.xs, minHeight: 48, paddingLeft: s.sm, paddingRight: s.md, borderRadius: radius.pill, backgroundColor: pressed ? p.pressed : p.raised, boxShadow: shadow(p, "raised") })}
                >
                  <BotAvatar bot={m} size={24} dark={p.dark} />
                  <T v="smallStrong">{`@${m.name}`}</T>
                </Pressable>
              ))}
            </View>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "flex-end", minHeight: 56, paddingLeft: s.lg, paddingRight: s.xs, paddingVertical: s.xs, borderRadius: 28, backgroundColor: p.raised, boxShadow: shadow(p, "lifted") }}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              onSubmitEditing={() => void send()}
              editable={!busy && !closed}
              placeholder={t("HM-BOT-05.placeholder")}
              accessibilityLabel={t("HM-BOT-05.placeholder")}
              placeholderTextColor={p.textSoft}
              style={[typeStyle(p, "body"), { flex: 1, minWidth: 0, color: p.text, minHeight: 48, paddingVertical: s.md }]}
              returnKeyType="send"
            />
            <Pressable
              onPress={() => void send()}
              disabled={busy || closed || !draft.trim()}
              accessibilityRole="button"
              accessibilityLabel={t("HM-CHAT-01.send")}
              accessibilityState={{ disabled: busy || closed || !draft.trim() }}
              style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
            >
              <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: !busy && !closed && draft.trim() ? p.accent : p.sunken }}>
                <Icon name="arrow-up" size={20} color={!busy && !closed && draft.trim() ? p.onAccent : p.textSoft} strokeWidth={2} fixed />
              </View>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>

      <SheetModal visible={menuOpen} onClose={() => setMenuOpen(false)} dismissable closeLabel={t("HM-CHAT-01.menuClose")}>
        <T v="title" role="header" style={{ marginBottom: s.lg }}>{group ? t("HM-BOT-05.title", { name: group.name }) : ""}</T>
        <Group>
          {members.map((m) => (
            <Row key={m.id} leading={<BotAvatar bot={m} size={32} dark={p.dark} />} title={m.name} chevron role="link" onPress={() => { setMenuOpen(false); router.push({ pathname: "/chat", params: { bot: m.id } }); }} />
          ))}
        </Group>
        <View style={{ height: s.md }} />
        <Group>
          <Row icon="trash-2" iconColor="coral" title={t("HM-BOT-05.delete")} titleColor="coral" onPress={() => { setMenuOpen(false); remove(); }} />
        </Group>
      </SheetModal>
    </SafeAreaView>
  );
}

function Entry({ entry, face, named, nameOf }: { entry: GroupEntry; face?: Face; named: boolean; nameOf(id: string): string | undefined }) {
  const p = usePalette();
  if (entry.kind === "user") {
    return (
      <View style={{ alignSelf: "flex-end", maxWidth: "80%", borderRadius: radius.bubble, paddingHorizontal: s.lg, paddingTop: 10, paddingBottom: 11, backgroundColor: p.userBubble }}>
        <T v="body" color="userText" selectable>{entry.text}</T>
      </View>
    );
  }
  if (entry.kind === "line") {
    const copy = lineCopy(entry, nameOf);
    if (!copy) return null;
    const tone = entry.line === "askedInChat" || entry.line === "noteInChat" ? p.amber : p.textSoft;
    return (
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: s.sm }}>
        <View style={{ height: 20, justifyContent: "center" }}><Icon name={entry.line === "askedInChat" || entry.line === "noteInChat" ? "hand" : "info"} size={20} color={tone} /></View>
        <T v="small" color="soft" style={{ flex: 1 }}>{t(copy.key, copy.vars)}</T>
      </View>
    );
  }
  if (!face) return null;
  return (
    <View style={{ gap: s.xs }}>
      {named ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: s.xs }}>
          <BotAvatar bot={face} size={22} dark={p.dark} />
          <T v="footnoteStrong" color="soft">{face.name}</T>
        </View>
      ) : null}
      <View style={{ alignSelf: "flex-start", maxWidth: "86%", borderRadius: radius.bubble, paddingHorizontal: s.lg, paddingTop: 10, paddingBottom: 11, backgroundColor: p.hermitBubble, borderWidth: StyleSheet.hairlineWidth, borderColor: p.hairline }}>
        <ReplyText blocks={replyBlocks(entry.text)} text={entry.text} color="hermitText" />
      </View>
    </View>
  );
}
