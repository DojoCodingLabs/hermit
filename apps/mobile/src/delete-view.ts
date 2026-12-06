// HM-SET-03: which of the erase screen's lines apply on this OS. Pure: tested under Node with node --test
// (delete-view.test.ts). WhatsApp capture reads Android notifications, so its line and the Android permissions
// note only apply on Android; iOS has no capture and no such permissions to mention.

export const ERASE_LIST = ["listData", "listMessages", "listKeys", "listCache", "listModel"] as const;

export type EraseListKey = (typeof ERASE_LIST)[number];

/** The "what goes" list keys and whether the permissions note shows, for React Native's `Platform.OS` (or any OS string). */
export function eraseLines(os: string): { list: readonly EraseListKey[]; permissionsStay: boolean } {
  const android = os === "android";
  return {
    list: android ? ERASE_LIST : ERASE_LIST.filter((k) => k !== "listMessages"),
    permissionsStay: android,
  };
}
