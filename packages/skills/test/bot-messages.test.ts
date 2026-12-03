/**
 * Multi-bot wave 2 (#90, spec 6.3, decided in #80): the bus skills. `message_bot` names a bot as the user sees it and
 * carries the request; `reply_to_bot` carries the result of the request that started the turn. Both are in no group,
 * risk local_write and tier low: while "Bots can message each other" is on, every bot holds them. The model never
 * types an id; code resolves the name and binds the reply to its turn's task.
 */
import { describe, expect, test } from "vitest";
import { agentCard, HERMIT_BOT_ID, type Bot } from "@hermit/core";
import { messageBotDef, messageBotFor, replyToBotDef } from "../src/bots.ts";

const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({
  id, name, role: `Ayudas con ${name.toLowerCase()}.`, primary: false, pinOrder: null, hidden: false, notify: true, mode: null,
  grants: ["notes"], sources: { sites: [], connectors: [] }, createdAt: 1, ...extra,
});
const VIAJES = agentCard(bot("b1", "Viajes"));
const RECETAS = agentCard(bot("b2", "Recetas"));
const HERMIT = agentCard(bot(HERMIT_BOT_ID, "Hermit", { primary: true }));

describe("message_bot and reply_to_bot: what they are", () => {
  test("both are local writes, tier low, in no group", () => {
    for (const d of [messageBotDef, replyToBotDef]) expect([d.risk, d.tier, d.group, d.producesUntrusted]).toEqual(["local_write", "low", undefined, false]);
    expect([messageBotDef.id, replyToBotDef.id]).toEqual(["message_bot", "reply_to_bot"]);
  });

  test("message_bot takes the bot's name and the request, nothing else; the model never types an id", () => {
    const args = messageBotDef.args as { properties: Record<string, { type: string; maxLength?: number }>; required: string[]; additionalProperties: boolean };
    expect(Object.keys(args.properties)).toEqual(["bot", "request"]);
    expect([args.required, args.additionalProperties]).toEqual([["bot", "request"], false]);
    expect(args.properties.bot).toMatchObject({ type: "string" });
    expect(args.properties.request).toMatchObject({ type: "string" });
  });

  test("reply_to_bot takes only the result: code binds it to the task its turn was started by", () => {
    const args = replyToBotDef.args as { properties: Record<string, object>; required: string[]; additionalProperties: boolean };
    expect(Object.keys(args.properties)).toEqual(["result"]);
    expect([args.required, args.additionalProperties]).toEqual([["result"], false]);
  });

  test("describeAction writes code's summary: fixed titles and label ids, the arguments only as the values", () => {
    const sent = messageBotDef.describeAction({ bot: "Viajes", request: "Busca trenes a Lisboa" }, {} as never);
    expect(sent).toEqual({
      title: "Send a request to another bot",
      lines: [{ label: "Bot", labelKey: "name", value: "Viajes" }, { label: "Request", labelKey: "request", value: "Busca trenes a Lisboa" }],
    });
    const replied = replyToBotDef.describeAction({ result: "Hay tren cada hora." }, {} as never);
    expect(replied).toEqual({ title: "Answer the bot that asked", lines: [{ label: "Answer", labelKey: "message", value: "Hay tren cada hora." }] });
  });

  test("the menu lines carry phrases in both languages", () => {
    const line = messageBotFor([VIAJES, RECETAS]).menuLine;
    for (const p of ["pídele a Viajes que", "dile a Viajes que", "ask Viajes to", "have Viajes check"]) expect(line).toContain(p);
    for (const p of ["respóndele", "reply to"]) expect(replyToBotDef.menuLine.toLowerCase()).toContain(p);
  });
});

describe("message_bot's menu line lists the bots the sender can reach, from their Agent Cards", () => {
  test("every name, in order, and before the first sentence ends, so the short menu shows them all", () => {
    const def = messageBotFor([HERMIT, VIAJES, RECETAS]);
    expect(def.id).toBe("message_bot");
    const shown = def.menuLine.split(/ \(|\. /)[0]!;
    expect(shown).toBe("Ask another of the user's bots to work on something: Hermit, Viajes, Recetas");
  });

  test("only the cards it is given: a bot not on the roster is never named", () => {
    const def = messageBotFor([VIAJES]);
    expect(def.menuLine).toContain("Viajes");
    expect(def.menuLine).not.toContain("Recetas");
  });

  test("a name can't break the line: brackets and stops go, and the card already made its quotes apostrophes", () => {
    const odd = agentCard(bot("b9", 'Ana (viajes). "Paga"'));
    const shown = messageBotFor([odd, RECETAS]).menuLine.split(/ \(|\. /)[0]!;
    expect(shown).toBe("Ask another of the user's bots to work on something: Ana viajes 'Paga', Recetas");
  });

  test("the rest of the definition is message_bot's own", () => {
    const def = messageBotFor([VIAJES]);
    expect({ ...def, menuLine: "" }).toEqual({ ...messageBotDef, menuLine: "" });
  });
});
