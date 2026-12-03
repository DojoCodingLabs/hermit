// HM-BOT-05 (#95): a group's members' faces, overlapping a little, as one picture named by the members' names. In the
// group chat's bar, its empty state and the roster's group rows.
import { View } from "react-native";
import type { Bot } from "@hermit/core";
import { t } from "../i18n";
import { usePalette } from "../use-palette";
import { BotAvatar } from "./BotAvatar";

type Face = Pick<Bot, "id" | "primary" | "look" | "name">;

/** The members' faces, overlapping a little, as one picture named by the members' names. */
export function GroupFaces({ members, size, dark }: { members: readonly Face[]; size: number; dark: boolean }) {
  const p = usePalette();
  return (
    <View style={{ flexDirection: "row" }} accessible accessibilityLabel={t("HM-BOT-05.members", { names: members.map((m) => m.name).join(", ") })}>
      {members.map((m, i) => (
        <View key={m.id} style={{ marginLeft: i === 0 ? 0 : -size / 3, borderRadius: size, backgroundColor: p.canvas, padding: 1 }} importantForAccessibility="no-hide-descendants">
          <BotAvatar bot={m} size={size} dark={dark} />
        </View>
      ))}
    </View>
  );
}
