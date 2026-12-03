/**
 * #101 (spec 6.7 and 7, decided in #81 point 9 and #79 points 5 and 6): each bot turn's model time, kept per bot, per
 * local day and per kind in `bot_days`: the user's turns in the chat, handoffs and routines in the background. Only the
 * model's own calls are timed, not the wait in the queue. Battery is shown only once a phone measured it. Synthetic names
 * only.
 */
import { describe, expect, test } from "vitest";
import { localDay } from "@hermit/core";
import { LONG_CUT_SCRIPT, NOW, setup, type World } from "./bot-harness.ts";

const ZONE = "America/Costa_Rica";
const HOUR = 3_600_000;
const BATTERY = { charging: false, batteryPercent: 80, thermalStatus: 0, screenOn: true, network: "cellular" as const, powerSave: false };
const MSG = (bot: string, request: string) => JSON.stringify({ choice: "message_bot", args: { bot, request } });
const REPLY = (result: string) => JSON.stringify({ choice: "reply_to_bot", args: { result } });

const kinds = async (w: World, botId: string) =>
  (await w.sql.query("SELECT model_ms_chat AS chat, model_ms_handoff AS handoff, model_ms_routine AS routine FROM bot_days WHERE bot_id = ? AND day = ?", [botId, localDay(w.now, ZONE)]))[0];
const sessionOf = async (w: World, botId: string) => w.hermit.resumeSession(botId);

describe("the user's turns count as chat time for the chat's bot", () => {
  test("a turn in Viajes' chat adds each model call's time to Viajes today, and nothing to another bot", async () => {
    const w = await setup(['{"choice":"respond"}', "Hay tren cada hora."], { callMs: 1_500 });
    await w.hermit.send(await sessionOf(w, "b1"), "¿hay trenes a Oporto?");
    // Two model calls (pick, then the answer), 1.5 s each.
    expect(await kinds(w, "b1")).toEqual({ chat: 3_000, handoff: 0, routine: 0 });
    expect(await kinds(w, "b2")).toBeUndefined();
  });

  test("Seguir, the user's tap in the chat, counts as chat time too", async () => {
    const w = await setup(LONG_CUT_SCRIPT, { callMs: 2_000 });
    const sessionId = await sessionOf(w, "hermit");
    await w.hermit.send(sessionId, "dame una receta de arroz con leche");
    const before = (await kinds(w, "hermit")) as { chat: number };
    await w.hermit.continueReply(sessionId);
    expect(((await kinds(w, "hermit")) as { chat: number }).chat).toBe(before.chat + 2_000);
  });
});

describe("a member's answer in a group chat (#95) is the user's turn", () => {
  test("it counts as chat time for the bot that answered, and nothing for the one not named", async () => {
    const w = await setup(['{"choice":"respond"}', "Hay vuelos el martes."], { callMs: 1_200 });
    const made = await w.hermit.groups.create({ name: "Vacaciones", botIds: ["b1", "b2"] });
    if (made.kind !== "done") throw new Error("expected done");
    await w.hermit.groups.send(made.group.id, "@Viajes ¿hay vuelos a Lima?");
    expect(await kinds(w, "b1")).toEqual({ chat: 2_400, handoff: 0, routine: 0 });
    expect(await kinds(w, "b2")).toBeUndefined();
  });
});

describe("handoffs and routines count as background time for the bot that worked", () => {
  test("Hermit's turn is chat time for Hermit; the handoff's alone turn is handoff time for Viajes", async () => {
    const w = await setup([MSG("Viajes", "Busca trenes de Lisboa a Oporto"), REPLY("Hay tren cada hora.")], { callMs: 4_000 });
    await w.hermit.send(await w.hermit.resumeSession(), "pídele a Viajes que busque trenes de Lisboa a Oporto");
    await w.hermit.handoffs.idle();
    expect(await kinds(w, "hermit")).toEqual({ chat: 4_000, handoff: 0, routine: 0 });
    expect(await kinds(w, "b1")).toMatchObject({ chat: 0, handoff: 4_000, routine: 0 });
  });

  test("a routine's Test on HM-BOT-04 is routine time for its bot", async () => {
    const w = await setup(['{"choice":"respond"}', "Sin novedades."], { callMs: 2_500 });
    const r = await w.hermit.bots.addRoutine("b1", "revisa los trenes a Oporto cada hora");
    if (r.kind !== "done") throw new Error("expected done");
    await w.hermit.bots.testRoutine(r.routine.id);
    expect(await kinds(w, "b1")).toEqual({ chat: 0, handoff: 0, routine: 5_000 });
  });

  test("a routine a wake ran on battery is routine time, and its wake still counts on battery for the cap", async () => {
    const w = await setup(['{"choice":"respond"}', "Sin novedades."], { callMs: 3_000 });
    const r = await w.hermit.bots.addRoutine("b1", "revisa los trenes a Oporto cada hora");
    if (r.kind !== "done") throw new Error("expected done");
    w.now = NOW + HOUR;
    expect(await w.hermit.botsWake.run({ conditions: () => BATTERY })).toMatchObject({ ran: true });
    expect(await kinds(w, "b1")).toEqual({ chat: 0, handoff: 0, routine: 6_000 });
    const [row] = await w.sql.query<{ battery: number }>("SELECT model_ms_battery AS battery FROM bot_days WHERE bot_id = 'b1'");
    expect(row!.battery).toBe(6_000);
  });
});

describe("Settings' view of usage (HM-SET-01)", () => {
  test("every bot, Hermit first, with today's and the week's model time, chat apart from background, and no battery number", async () => {
    const w = await setup(['{"choice":"respond"}', "Hay tren cada hora."], { callMs: 1_000 });
    await w.hermit.send(await sessionOf(w, "b1"), "¿hay trenes a Oporto?");
    const view = await w.hermit.botUsage();
    // No phone measured battery per bot yet (#105): the view carries no battery figure at all.
    expect(view.battery).toBeUndefined();
    expect(view.rows.map((r) => [r.botId, r.name])).toEqual([["hermit", "Hermit"], ["b1", "Viajes"], ["b2", "Recetas"]]);
    const zero = { chatMs: 0, backgroundMs: 0, batteryMs: 0 };
    expect(view.rows.find((r) => r.botId === "b1")).toMatchObject({ today: { chatMs: 2_000, backgroundMs: 0, batteryMs: 0 }, week: { chatMs: 2_000, backgroundMs: 0, batteryMs: 0 } });
    expect(view.rows.find((r) => r.botId === "b2")).toMatchObject({ today: zero, week: zero });
  });

  test("a deleted bot's usage goes with it", async () => {
    const w = await setup(['{"choice":"respond"}', "Una receta."], { callMs: 1_000 });
    await w.hermit.send(await sessionOf(w, "b2"), "¿qué cocino hoy?");
    expect(await kinds(w, "b2")).toMatchObject({ chat: 2_000 });
    await w.store.remove("b2");
    expect(await w.sql.query("SELECT bot_id FROM bot_days WHERE bot_id = 'b2'")).toEqual([]);
    expect((await w.hermit.botUsage()).rows.map((r) => r.botId)).toEqual(["hermit", "b1"]);
  });
});
