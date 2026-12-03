// HM-BOT-05 (#95): what the group chat and the roster's group rows show, as plain functions the tests read. The `@`
// suggestions come from the members' names; code's lines are worded from their codes and the members' names now.
import type { GroupEntry, GroupView } from "@hermit/runtime";

type Member = { id: string; name: string };
type Copy = { key: string; vars: Record<string, string> };

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The `@` word being typed at the end of the draft: what follows the @, or undefined when there is none. */
function typedMention(draft: string): string | undefined {
  const m = /(?:^|\s)@([\p{L}\p{N}]*)$/u.exec(draft);
  return m ? m[1] : undefined;
}

/** The members to offer while an `@` word is typed: those whose names start with it (accents and case ignored). */
export function mentionSuggestions<M extends Member>(draft: string, members: readonly M[]): M[] {
  const typed = typedMention(draft);
  if (typed === undefined) return [];
  const q = fold(typed);
  return members.filter((m) => fold(m.name).startsWith(q));
}

/** The draft with the `@` word being typed replaced by the whole name and a space. */
export function applyMention(draft: string, name: string): string {
  return draft.replace(/@[\p{L}\p{N}]*$/u, `@${name} `);
}

/** A code-written line in the user's language; undefined when every bot it names is gone. */
export function lineCopy(entry: Pick<Extract<GroupEntry, { kind: "line" }>, "line" | "botIds">, nameOf: (id: string) => string | undefined): Copy | undefined {
  const names = entry.botIds.flatMap((id) => {
    const n = nameOf(id);
    return n === undefined ? [] : [n];
  });
  if (entry.botIds.length && !names.length) return undefined;
  switch (entry.line) {
    case "nameOne": return { key: "HM-BOT-05.nameOne", vars: {} };
    case "notAsked": return { key: "HM-BOT-05.notAsked", vars: { names: names.join(", ") } };
    default: return { key: `HM-BOT-05.${entry.line}`, vars: { name: names[0]! } };
  }
}

/** A group's row on the roster: the user's words as "You: ...", a member's as "Name: ...", or nothing said yet. */
export function groupRowLine(preview: GroupView["preview"], nameOf: (id: string) => string | undefined): { key: string; vars?: Record<string, string> } {
  if (!preview) return { key: "HM-BOT-01.empty" };
  if (preview.who === "user") return { key: "HM-BOT-01.you", vars: { text: preview.text } };
  const name = preview.botId ? nameOf(preview.botId) : undefined;
  return name ? { key: "HM-BOT-05.said", vars: { name, text: preview.text } } : { key: "HM-BOT-01.empty" };
}

/** The picker creates a group of 2 to 6 bots (spec 6.1). */
export const canCreate = (picked: number) => picked >= 2 && picked <= 6;

/**
 * After "Delete the group": back to the roster only once it is gone. While a message to it is being answered the runtime
 * refuses, and the screen stays and says so.
 */
export function afterRemove(removed: boolean): { kind: "back" } | { kind: "stay"; key: "HM-BOT-05.deleteBusy" } {
  return removed ? { kind: "back" } : { kind: "stay", key: "HM-BOT-05.deleteBusy" };
}
