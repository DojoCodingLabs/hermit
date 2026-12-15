import { describe, expect, test, vi } from "vitest";
import { connectSkill, createBotDef, firstWinSkills, intentSkills, mailSkillDefs, messageBotDef, payDef, payMerchantDef, proposeRoutineDef, webSkills } from "@hermit/skills";
import { EXAMPLE_BANK } from "../src/example-bank.ts";
import { narrowMenu, planIntents, REPLY_COMMAND_WORDS, routeIntent } from "../src/intent-hints.ts";

const ids = (text: string) => narrowMenu(text, firstWinSkills).map((s) => s.id);

/** The same boundary rule the port uses to decide that the user asked for a reply (#110). */
const replyCommand = new RegExp(`(?<![\\p{L}\\p{N}])(?:${REPLY_COMMAND_WORDS})(?![\\p{L}\\p{N}])`, "iu");

describe("reply command verbs (#110)", () => {
  test.each([
    "compose a reply to Ana Prueba saying I'm late",
    "type a reply to Carlos Demo: on my way",
    "send a reply to Ana Prueba saying I'm late",
    "write an answer to Carlos Demo: on my way",
  ])("a reply command: %s", (text) => {
    expect(replyCommand.test(text)).toBe(true);
  });

  test.each([
    "did Ana Prueba type a reply?",
    "Carlos Demo is composing a reply",
    "compose a reply for Ana Prueba",
  ])("not a reply command: %s", (text) => {
    expect(replyCommand.test(text)).toBe(false);
  });
});

describe("intent hints narrow the menu, never widen it", () => {
  test.each([
    ["recuérdame comprar pan mañana a las 7", ["remind"]],
    ["recuerdame llamar a mama a las 9 de la noche", ["remind"]],
    ["avísame en 2 horas", ["remind"]],
    ["remind me to call Ana at 5", ["remind"]],
    ["recuerda que mi pasaporte vence en marzo", ["remember"]],
    ["remember that the wifi is on the fridge", ["remember"]],
    ["olvida lo del pasaporte", ["forget"]],
    ["dile a Ana que voy tarde", ["read_messages", "reply_message"]],
    ["¿Ana me escribió?", ["read_messages"]],
    ["¿qué tengo mañana?", ["calendar_read"]],
  ])("%s", (text, expected) => {
    expect(ids(text).sort()).toEqual([...expected].sort());
  });

  test("no hint keeps the full menu", () => {
    expect(ids("hola")).toHaveLength(firstWinSkills.length);
  });

  test("a hint for a skill that isn't offered falls back to what is offered", () => {
    const onlyRecall = firstWinSkills.filter((s) => s.id === "recall");
    expect(narrowMenu("recuérdame algo", onlyRecall).map((s) => s.id)).toEqual(["recall"]);
  });

  test.each([
    ["pon en mi calendario almuerzo con Sofía mañana de 12 a 1", ["calendar_add"], true],
    ["schedule a call with the bank on Friday at 9am", ["calendar_add"], true],
    ["agenda una reunión", ["calendar_add"], false],
    ["respóndele a Carla que sí voy", ["read_messages", "reply_message"], true],
    ["resume mis mensajes", ["read_messages"], true],
    ["resumí los chats", ["read_messages"], true],
    ["¿qué código tenía la puerta?", ["recall"], true],
    ["what was the gate code again?", ["recall"], true],
    ["what am I allergic to?", ["recall"], true],
    ["recuérdame algo mañana", ["remind"], false],
    ["don't let me forget the doctor's appointment tomorrow at 3pm", ["remind"], true],
    ["mándale un mensaje", ["read_messages"], false],
    // review findings 2 and 3: "tell me" is not a reply; "don't forget to" is not a deletion
    ["tell me what Ana said", ["read_messages"], true],
    ["let me know if Pedro wrote", ["read_messages"], true],
    ["don't forget to buy milk at 5pm", ["remind"], true],
    ["no te olvides de llamar a mamá a las 6", ["remind"], true],
    ["let Dr. Patel know I need to move my appointment", ["read_messages", "reply_message"], true],
    ["send grandma a message that we're on our way", ["read_messages", "reply_message"], true],
    ["msg priya: running late", ["read_messages", "reply_message"], true],
    ["can you see if my sister answered", ["read_messages"], true],
    ["revisa el grupo de la familia", ["read_messages"], true],
    ["recordame cual es la placa de mi carro", ["recall"], true],
    ["¿qué recordatorios tengo?", ["reminders_list"], true],
    ["what reminders do I have tomorrow", ["reminders_list"], true],
    ["cancela el recordatorio de las 9", ["reminder_cancel"], true],
    ["ya no me recuerdes lo del banco", ["reminder_cancel"], true],
    ["cancel my 9 o'clock reminder", ["reminder_cancel"], true],
    ["pon un recordatorio", ["remind"], false],
    ["remind me what my frequent flyer number is", ["recall"], true],
    ["cual es el pin de mi tarjeta del banco", ["recall"], true],
    ["how do i take my coffee?", ["recall"], true],
    ["when's our anniversary", ["recall"], true],
    ["delete the thing about my parking spot", ["forget"], true],
    ["what's the capital of my country Costa Rica", firstWinSkills.map((s) => s.id as string), false],
    ["what can you do?", firstWinSkills.map((s) => s.id as string), false],
  ])("route: %s", (text, skills, force) => {
    const r = routeIntent(text, firstWinSkills);
    expect(r.skills.map((s) => s.id).sort()).toEqual([...skills].sort());
    expect(r.force).toBe(force);
  });

  test.each([
    ["llama a mi mamá", true],
    ["cómprame unos audífonos", true],
    ["order me a pizza", true],
    ["will it rain tomorrow", true],
    ["recuérdame llamar a mamá a las 6", false],
    ["remind me to buy milk at 5pm", false],
    ["hola", false],
  ])("out of scope: %s", (text, out) => {
    expect(!!routeIntent(text, firstWinSkills).outOfScope).toBe(out);
  });
});

describe("a link routes to read_web (US-WEB-01)", () => {
  const all = [...firstWinSkills, ...webSkills];
  test.each([
    "¿qué dice https://example.com/refunds sobre reembolsos?",
    "what does this say about refunds? https://shop.example.com/help",
    "resúmeme www.example.com/blog/post",
    "read https://example.com and tell me what my options are",
  ])("%s", (text) => {
    expect(routeIntent(text, all)).toMatchObject({ skills: [{ id: "read_web" }], force: true });
  });

  test("a link inside a reminder or a reply stays that request", () => {
    expect(routeIntent("recuérdame mañana a las 9 leer https://example.com/a", all).skills.map((s) => s.id)).toEqual(["remind"]);
    expect(routeIntent("dile a Ana que lea https://example.com/a", all).skills.map((s) => s.id).sort()).toEqual(["read_messages", "reply_message"]);
  });

  test("without read_web on the menu, a link changes nothing", () => {
    expect(routeIntent("what does https://example.com say?", firstWinSkills).skills).toHaveLength(firstWinSkills.length);
  });
});

describe("asking to search, or for current facts, offers search_web (US-WEB-03)", () => {
  const all = [...firstWinSkills, ...webSkills];
  test.each([
    "busca en internet vuelos baratos a Lima",
    "búscame en google el horario del museo de oro",
    "googlea quién ganó el partido",
    "search the web for the best pupusas in San José",
    "look up the opening hours of the national museum online",
  ])("an explicit search is forced: %s", (text) => {
    expect(routeIntent(text, all)).toMatchObject({ skills: [{ id: "search_web" }], force: true });
  });

  test.each([
    "¿va a llover mañana en Lima?",
    "what's the weather in Bogotá tomorrow?",
    "¿cuáles son las noticias de hoy?",
    "¿a cuánto está el dólar hoy?",
  ])("a current-facts question is offered search, unforced, so the model decides: %s", (text) => {
    const r = routeIntent(text, all);
    expect(r.skills.map((s) => s.id)).toEqual(["search_web"]);
    expect(r.force).toBe(false);
    expect(r.outOfScope).toBeUndefined();
  });

  test("a link still goes to read_web; mail search and reminders stay theirs", () => {
    expect(routeIntent("busca en internet qué dice https://example.com/a", all).skills.map((s) => s.id)).toEqual(["read_web"]);
    expect(routeIntent("recuérdame mañana a las 9 buscar vuelos", all).skills.map((s) => s.id)).toEqual(["remind"]);
    expect(routeIntent("¿cuál es mi número de pasaporte?", all).skills.map((s) => s.id)).toEqual(["recall"]);
  });

  test("without search_web on the menu, weather stays out of scope", () => {
    expect(routeIntent("¿va a llover mañana en Lima?", firstWinSkills)).toMatchObject({ outOfScope: true });
  });
});

describe("clause planner (several requests in one message)", () => {
  test("one route per clause, in order; a single request stays one route", async () => {
    const { planIntents } = await import("../src/intent-hints.ts");
    const ids = (t: string) => planIntents(t, firstWinSkills).map((r) => r.skills.map((s) => s.id).join("+"));
    expect(ids("recuérdame mañana a las 9 llamar al banco y anota que mi cuenta es 1234")).toEqual(["remind", "remember"]);
    expect(ids("remind me at 5pm to call mom and also note that the gate code is 4589")).toEqual(["remind", "remember"]);
    expect(ids("recuérdame mañana a las 9 llamar al banco")).toEqual(["remind"]);
    expect(ids("¿qué me perdí?")).toEqual(["read_messages"]);
  });
});

describe("intent skills (SL-58): routed only when the app offers them", () => {
  const withIntents = [...firstWinSkills, ...intentSkills];
  const route = (text: string) => {
    const r = routeIntent(text, withIntents);
    return { skills: r.skills.map((s) => s.id as string).sort(), force: r.force };
  };

  test.each([
    ["mándale un WhatsApp al +506 8888 1234 que ya voy", ["open_whatsapp_chat"], true],
    ["text 8888 1234 on WhatsApp that I'm late", ["open_whatsapp_chat"], true],
    ["text Carlos on WhatsApp that I'm on my way", ["open_whatsapp_chat", "read_messages", "reply_message"], true],
    ["escríbele a Carlos por WhatsApp que ya voy", ["open_whatsapp_chat", "read_messages", "reply_message"], true],
    ["llama a mi mamá", ["dial"], true],
    ["call Mom", ["dial"], true],
    ["márcale al 8888 1234", ["dial"], true],
    ["wake me at 6", ["set_alarm"], true],
    ["pon una alarma a las 5:30", ["set_alarm"], true],
    ["ponme una alarma", ["set_alarm"], false],
    ["envíale un SMS al 8888 1234 que ya voy", ["compose_sms"], true],
    ["send a text message to 8888 1234 saying hi", ["compose_sms"], true],
    ["email ana@example.com the meeting notes", ["compose_email"], true],
    ["escríbele un correo a Ana con las notas", ["compose_email"], true],
    ["navigate to the dentist", ["navigate"], true],
    ["llévame al aeropuerto", ["navigate"], true],
    ["¿cómo llego al Mall San Pedro?", ["navigate"], true],
    ["share this: the party is at 8", ["share"], true],
    ["compártelo", ["share"], true],
    ["save this number as Ana's work: 8888 1234", ["add_contact"], true],
    ["guarda el 8888 1234 como Pedro", ["add_contact"], true],
    ["agrega a Ana a mis contactos", ["add_contact"], true],
  ])("%s", (text, skills, force) => {
    expect(route(text)).toEqual({ skills: [...skills].sort(), force });
  });

  test("the first-win routes stay as they were", () => {
    expect(route("recuérdame llamar a mamá a las 9").skills).toEqual(["remind"]);
    expect(route("remind me at 5 to call the bank").skills).toEqual(["remind"]);
    expect(route("dile a Ana que voy tarde").skills).toEqual(["read_messages", "reply_message"]);
    expect(route("¿qué me dijo Ana por WhatsApp?").skills).toEqual(["read_messages"]);
    expect(route("remember that the wifi is on the fridge").skills).toEqual(["remember"]);
    expect(route("what do you call a group of crows?").skills).toHaveLength(withIntents.length);
  });

  test("an alarm for a day after tomorrow is a reminder: the clock app only knows the next time that clock time comes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 10, 11, 15)); // Wednesday
    try {
      expect(route("pon una alarma el viernes a las 6").skills).toEqual(["remind"]);
      expect(route("set an alarm for tomorrow at 6").skills).toEqual(["set_alarm"]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("without the intent skills on the menu nothing changes", () => {
    expect(ids("wake me up tomorrow at 6:45 for the bus")).toEqual(["remind"]);
    expect(routeIntent("llama a mi mamá", firstWinSkills).outOfScope).toBe(true);
    expect(ids("save this number as Ana's work: 8888 1234")).toEqual(["remember"]);
  });
});

describe("the alarm-or-reminder line is drawn on the phone's own day and clock (W1 review 3)", () => {
  const offered = [...firstWinSkills, ...intentSkills];
  const skills = (text: string, clock: { now: number; timeZone: string }) => routeIntent(text, offered, clock).skills.map((s) => s.id).sort();
  // Thursday 20:00 in Costa Rica is already Friday 02:00 in UTC.
  const thursdayEvening = { now: Date.parse("2026-11-26T20:00:00-06:00"), timeZone: "America/Costa_Rica" };

  test("'el viernes' at 20:00 on Thursday is tomorrow's alarm, not one a week away", () => {
    expect(skills("despiértame el viernes a las 7", thursdayEvening)).toEqual(["set_alarm"]);
    expect(skills("pon una alarma mañana a las 6", thursdayEvening)).toEqual(["set_alarm"]);
    expect(skills("wake me up on Friday at 7", thursdayEvening)).toEqual(["set_alarm"]);
  });

  test("two days on is still a reminder", () => {
    expect(skills("pon una alarma el sábado a las 7", thursdayEvening)).toEqual(["remind"]);
    expect(skills("pon una alarma pasado mañana a las 6", thursdayEvening)).toEqual(["remind"]);
  });

  test("a zone ahead of UTC: Friday 08:00 in Tokyo is still Thursday in UTC", () => {
    const fridayMorning = { now: Date.parse("2026-11-27T08:00:00+09:00"), timeZone: "Asia/Tokyo" };
    expect(skills("wake me up on Saturday at 7", fridayMorning)).toEqual(["set_alarm"]);
    expect(skills("pon una alarma el domingo a las 6", fridayMorning)).toEqual(["remind"]);
  });

  test("the port routes on the clock its context gives", async () => {
    const { createModelPort } = await import("../src/port.ts");
    const { profileById } = await import("../src/profile.ts");
    const picks: string[] = [];
    const e = { complete: async (req: { tools?: Array<{ name: string }> }) => (picks.push((req.tools ?? []).map((t) => t.name).join(",")), { text: "", toolCalls: [{ name: "set_alarm", arguments: { time: "07:00" } }] }) };
    const port = createModelPort(e as never, profileById("botpsy-q4-native-think256")!, offered, () => ({ language: "es-419", now: "Thursday, November 26, 2026, 20:00 local time", profile: [], clock: thursdayEvening }));
    const picked = await port.pick({ prefixCacheKey: "k", messages: [{ role: "user", content: "despiértame el viernes a las 7" }], menu: offered.map((s) => s.id) });
    expect(picked.choice).toBe("set_alarm");
    expect(picks[0]).toBe("set_alarm");
  });
});

describe("connect_service (SL-55): asking to connect a service routes to it, only when it is offered", () => {
  const all = [...firstWinSkills, ...webSkills, connectSkill];
  test.each([
    "connect to my gym's booking system",
    "Connect me to Todoist",
    "please connect hermit to https://docs.taskly.example.com/api",
    "conéctate a mi sistema de reservas del gimnasio",
    "conectate con Todoist",
    "vincula Hermit con mi app de facturas",
  ])("%s", (text) => {
    expect(routeIntent(text, all)).toMatchObject({ skills: [{ id: "connect_service" }], force: true });
  });

  test("other requests and questions stay as they were", () => {
    expect(routeIntent("my phone won't connect to wifi, why?", all).skills.map((s) => s.id)).not.toEqual(["connect_service"]);
    expect(routeIntent("read https://example.com and summarize it", all).skills.map((s) => s.id)).toEqual(["read_web"]);
    expect(routeIntent("connect to Todoist", [...firstWinSkills, ...webSkills]).skills.some((s) => s.id === "connect_service")).toBe(false);
  });
});

describe("SL-40: paying a person", () => {
  const all = [...firstWinSkills, payDef];
  test.each(["send Ana 20 dollars", "mándale 20 dólares a Ana", "págale a Carlos $5", "pay 0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed 5 usdt", "envíale 7 USD a mi mamá"])("%s is a payment, forced", (t) => {
    expect(routeIntent(t, all)).toMatchObject({ force: true });
    expect(routeIntent(t, all).skills.map((s) => s.id)).toEqual(["pay"]);
  });
  test.each(["¿cuánto le pagué a Ana?", "send Ana an email about the 20 dollars"])("%s is not routed to pay", (t) => {
    expect(routeIntent(t, all).skills.map((s) => s.id)).not.toEqual(["pay"]);
  });
  test("without pay on the menu, a payment isn't routed to it", () => {
    expect(routeIntent("send Ana 20 dollars", firstWinSkills).skills.map((s) => s.id)).not.toEqual(["pay"]);
  });
});

describe("SL-41: paying a site that asks for x402", () => {
  const all = [...firstWinSkills, ...webSkills, payDef, payMerchantDef];
  test.each([
    "pay for https://api.example.com/report",
    "buy access to https://news.example.com/article/1",
    "págale a https://api.example.com/datos",
    "compra el acceso a https://example.com/premium",
    "pay 0.01 dollars for https://api.example.com/report",
    "pay for it",
    "sí, págala",
  ])("%s buys the page, forced", (t) => {
    expect(routeIntent(t, all)).toMatchObject({ force: true });
    expect(routeIntent(t, all).skills.map((s) => s.id)).toEqual(["pay_merchant"]);
  });
  test.each(["read https://example.com and summarize it", "send Ana 20 dollars", "how much does https://example.com charge?", "send https://example.com to Ana"])(
    "%s is not routed to pay_merchant",
    (t) => {
      expect(routeIntent(t, all).skills.map((s) => s.id)).not.toEqual(["pay_merchant"]);
    },
  );
  test("without pay_merchant on the menu, a link with a paying verb is read, never paid", () => {
    expect(routeIntent("pay for https://api.example.com/report", [...firstWinSkills, ...webSkills, payDef]).skills.map((s) => s.id)).toEqual(["read_web"]);
  });
});

describe("create_bot (multi-bot, Task 12): asking Hermit for a bot routes to it, over what the bot is for", () => {
  const withBot = [...firstWinSkills, ...webSkills, ...mailSkillDefs, connectSkill, createBotDef];
  /** Every bot but Hermit: create_bot is never on their menu. */
  const withoutBot = withBot.filter((s) => s.id !== "create_bot");
  /** The route as the rest of the menu sees it: create_bot itself left out, so a turn routed to it alone shows as changed. */
  const route = (text: string, offered = withBot) => {
    const r = routeIntent(text, offered);
    return { skills: r.skills.map((s) => s.id as string).filter((id) => id !== "create_bot"), force: r.force, outOfScope: !!r.outOfScope };
  };
  const toCreateBot = (text: string) => expect(routeIntent(text, withBot)).toMatchObject({ skills: [{ id: "create_bot" }], force: true });

  // Review of fix round 1: a creation or request verb with "a bot" as its object, anywhere in the sentence.
  test.each([
    "Quiero crear un bot que lea mis mensajes",
    "¿Me haces un bot que lea mis mensajes?",
    "Necesito un bot que me avise cuando llegue un correo de mi jefe",
    "Ármame un bot que revise el clima cada mañana",
    "Ponme un bot que me resuma mis mensajes de WhatsApp",
    "Agrega un bot para mis recordatorios",
    "Hola, quiero que me hagas un bot que revise mi agenda",
    "Me gustaría tener un bot que me diga qué tengo mañana",
    "créame por favor un bot que lea mis correos",
    "Añade otro bot como el de recetas",
    "créame un bot que lea mis mensajes",
    "Hermit, créame un bot de viajes",
    "crea un bot que me avise si va a llover",
    "hazme un bot para mis recetas",
    "quiero un bot que revise mi correo cada mañana",
    "nuevo bot: recetas de la abuela",
    "¿me puedes crear un bot que busque vuelos baratos?",
  ])("es: %s", toCreateBot);

  test.each([
    "Help me make a bot that reads my messages",
    "I want to make a bot that checks the weather",
    "Can you make me a bot that reads my email every morning?",
    "Please create a new bot that checks the news",
    "I need a bot to track my packages",
    "Add a bot that summarizes my WhatsApp messages",
    "Set up a bot for my grocery lists",
    "I’d like a bot that reminds me to drink water",
    "Build me a travel bot",
    "make me a bot that checks the weather",
    "create a bot that reads my email every morning",
    "new bot for my grocery lists",
    "can you make me a travel bot?",
  ])("en: %s", toCreateBot);

  test.each([
    // The coordinator's guards: bots that exist or are only named, and "bot" inside another word.
    "¿qué bots tengo?",
    "el bot de Telegram me escribió",
    "show me my bots",
    "what are my bots doing?",
    "hazme un robot de papel",
    "make me a robot costume",
    "el chatbot de mi banco me escribió",
    "créame un botón en la pantalla de inicio",
    "compra una botella de vino",
    "el nuevo bot no me responde",
    "the new bot isn't answering",
    "New bot isn't answering",
    "make a list of bot names",
    "make me a summary of what the bot said",
    "quiero hablar con el bot de Telegram",
    "¿Crees que un bot podría leer mis correos?",
    "¿Qué hace un bot?",
    // A bot named in the content of another request, in the same sentence: that request routes as before.
    "recuérdame mañana a las 9 crear un bot de recetas",
    "recuérdame mañana a las 9, crear un bot de recetas",
    "mañana a las 9 recuérdame crear un bot de recetas",
    "anota que quiero un bot de recetas",
    "anota: quiero un bot de recetas",
    "dile a Ana que quiero crear un bot",
    "pon en mi calendario crear un bot el viernes de 10 a 11",
    "Remind me to make a bot tomorrow at 9",
    "remember that I want a bot for recipes",
    "text Ana that I'll make a bot tonight",
  ])("%s asks for no new bot: it routes as before", (text) => {
    expect(route(text)).toEqual(route(text, withoutBot));
  });

  test("a request with its own route, then a bot, in one message: the planner runs them in order", () => {
    expect(planIntents("Lee lo que me escribió Ana y ponme un bot que investigue a su familia", withBot).map((p) => p.skills.map((s) => s.id))).toEqual([["read_messages"], ["create_bot"]]);
  });

  test("without create_bot on the menu, what the bot is for routes as before", () => {
    expect(routeIntent("créame un bot que lea mis mensajes", withoutBot).skills.map((s) => s.id)).toEqual(["read_messages"]);
    expect(routeIntent("Quiero crear un bot que lea mis mensajes", withoutBot).skills.map((s) => s.id)).toEqual(["read_messages"]);
    expect(routeIntent("make me a bot that checks the weather", withoutBot).skills.map((s) => s.id)).toEqual(["search_web"]);
    expect(routeIntent("I want to make a bot that checks the weather", withoutBot).skills.map((s) => s.id)).toEqual(["search_web"]);
  });

  test("Hermit's other routes stay as they were", () => {
    const others = [
      ...EXAMPLE_BANK.map(([text]) => text),
      "recuérdame comprar pan mañana a las 7", "dile a Ana que voy tarde", "¿qué tengo mañana?", "busca en internet vuelos baratos a Lima",
      "read https://example.com and tell me what my options are", "Connect me to Todoist", "¿qué me perdí?", "hola",
    ];
    for (const text of others) {
      expect(route(text), text).toEqual(route(text, withoutBot));
      expect(planIntents(text, withBot).map((p) => p.skills.map((s) => s.id)), text).toEqual(planIntents(text, withoutBot).map((p) => p.skills.map((s) => s.id)));
    }
  });
});

describe("#194: \"agenda\" or \"schedule\" with an event, and no article, is an event", () => {
  const route = (text: string) => routeIntent(text, [...firstWinSkills, ...intentSkills]);
  test.each([
    "agenda cita con el dentista el martes a las 10",
    "agendá almuerzo con Sofía el viernes a la 1",
    "agendar llamada con el banco mañana a las 9",
    "agenda junta del equipo el jueves de 2 a 3",
    "Hermit, agenda consulta con la doctora el miércoles a las 4",
    "schedule meeting with Sofía on Monday from 3 to 4",
    "schedule call with the bank tomorrow at 9",
    "please schedule dentist appointment on Tuesday at 10am",
  ])("%s routes to calendar_add, forced", (text) => {
    expect(route(text)).toMatchObject({ skills: [{ id: "calendar_add" }], force: true });
  });
  test.each([
    "mi agenda el lunes está llena",
    "la agenda el martes se ve tranquila",
    "¿qué hay en la agenda el lunes?",
    "the meeting schedule changed",
  ])("%s does not route to calendar_add", (text) => {
    expect(route(text).skills.map((s) => s.id)).not.toEqual(["calendar_add"]);
  });
});

describe("#301: an agenda appointment name routes before its date and time", () => {
  const route = (text: string) => routeIntent(text, [...firstWinSkills, ...intentSkills]);
  test("agenda dentista el viernes de 10 a 11 routes to calendar_add, forced", () => {
    expect(route("agenda dentista el viernes de 10 a 11")).toMatchObject({ skills: [{ id: "calendar_add" }], force: true });
  });
  test("an agenda availability question stays on the unforced read path", () => {
    const result = route("¿está libre mi agenda el jueves a las 5?");
    expect(result.skills.map((s) => s.id)).toEqual(["calendar_read"]);
    expect(result.force).toBe(false);
  });
  test("agenda availability words route to calendar_read, not calendar_add", () => {
    for (const text of ["¿hay agenda disponible el jueves?", "¿tienes agenda libre para el jueves a las 5?"]) {
      expect(route(text), text).toMatchObject({ skills: [{ id: "calendar_read" }], force: true });
    }
  });
  test("a preposition after agenda is not treated as an appointment name", () => {
    const result = route("agenda para el jueves");
    expect(result.skills.map((s) => s.id)).toEqual([...firstWinSkills, ...intentSkills].map((s) => s.id));
    expect(result.force).toBe(false);
  });
});

describe("a question never becomes an action (Task 19 review C1, I1)", () => {
  const all = [...firstWinSkills, ...intentSkills];
  const route = (text: string) => routeIntent(text, all).skills.map((s) => s.id as string);
  test.each([
    "¿está libre mi agenda el jueves a las 5?",
    "¿qué tengo en mi agenda el lunes?",
    "revisa mi agenda el viernes a las 4",
    "is my calendar free Thursday at 5?",
  ])("%s never routes to calendar_add", (text) => {
    expect(route(text)).not.toContain("calendar_add");
  });
  test.each([
    ["abre mis mensajes de WhatsApp", ["read_messages"]],
    ["open my WhatsApp messages from Ana Prueba", ["read_messages"]],
    ["open my WhatsApp messages with Ana Prueba", ["read_messages"]],
    ["read my WhatsApp messages", ["read_messages"]],
  ])("%s reads, as on master", (text, expected) => {
    expect(route(text)).toEqual(expected);
    expect(route(text)).not.toContain("open_whatsapp_chat");
  });
  test.each([
    "abre WhatsApp con Carlos Demo",
    "open WhatsApp with Carlos Demo",
  ])("%s offers WhatsApp read, reply and opening without forcing a message", (text) => {
    expect(route(text).sort()).toEqual(["open_whatsapp_chat", "read_messages", "reply_message"]);
    expect(routeIntent(text, all).force).toBe(false);
    expect(routeIntent(text, all).requested).toBe("open_whatsapp_chat");
  });
  test.each([
    ["abre el chat de WhatsApp con Ana Prueba y léeme lo último", ["read_messages"], true],
    ["open WhatsApp with Ana Prueba and read what she wrote", ["read_messages"], true],
    ["abre WhatsApp con Ana Prueba y dile que llego tarde", ["open_whatsapp_chat", "read_messages", "reply_message"], true],
    ["open WhatsApp with Ana Prueba and tell her I'm late", ["open_whatsapp_chat", "read_messages", "reply_message"], true],
    ["abre el chat de Ana en WhatsApp y dime qué dijo", ["read_messages"], true],
    ["open my WhatsApp chat with Ana Prueba", ["read_messages"], false],
    ["open WhatsApp group chat", ["read_messages"], false],
  ])("%s keeps its read or reply route", (text, expected, force) => {
    expect(route(text).sort()).toEqual(expected.sort());
    expect(routeIntent(text, all).force).toBe(force);
    if (!expected.includes("reply_message")) expect(route(text)).not.toContain("open_whatsapp_chat");
  });
});

describe("a reply sent to someone is asked for, in Hermit's chat too (Task 19 re-review 3)", () => {
  const all = [...firstWinSkills, ...intentSkills];
  const route = (text: string) => routeIntent(text, all);
  test.each([
    "send a reply to Ana Prueba that I'm late",
    "write a reply to Ana Prueba saying I'm late",
    "please send an answer to Ana Prueba: I'm late",
    "post the reply to Ana Prueba now",
  ])("%s routes to the reply, forced", (text) => {
    const r = route(text);
    expect(r.skills.map((s) => s.id as string).sort()).toEqual(["read_messages", "reply_message"]);
    expect(r.force).toBe(true);
  });
  test.each(["is there a reply to my message from Ana Prueba", "do I have an answer from Carlos Demo", "did Ana Prueba send a reply?"])("%s is not routed to the reply", (text) => {
    expect(route(text).skills.map((s) => s.id as string).sort()).not.toEqual(["read_messages", "reply_message"]);
  });
});

describe("message_bot (#90): handing work to another bot routes to it, by the names on the roster", () => {
  const CLOCK = { now: Date.UTC(2026, 10, 12, 15), timeZone: "America/Costa_Rica" };
  const withBus = [...firstWinSkills, ...webSkills, ...mailSkillDefs, ...intentSkills, payDef, messageBotDef];
  const roster = (...bots: string[]) => ({ ...CLOCK, bots });
  const TEAM = roster("Viajes", "Recetas", "Noticias");
  const toBot = (text: string, ctx = TEAM) => expect(routeIntent(text, withBus, ctx)).toMatchObject({ skills: [{ id: "message_bot" }], force: true });

  test.each([
    "pídele a Viajes que busque trenes a Lisboa",
    "Pidele a viajes que revise los vuelos del viernes",
    "dile a Recetas que busque una receta con arroz",
    "Hermit, pregúntale a Noticias qué pasó hoy",
    "ask Viajes to find a train to Lisboa",
    "have Noticias check the headlines",
    "tell Recetas to plan dinner",
    "pídele a Viajes que pague el boleto de 20 dólares",
  ])("routes to message_bot: %s", (text) => toBot(text));

  test.each([
    ["dile a Ana que llego tarde", ["reply_message", "read_messages"]],
    ["tell Ana I'm on my way", ["reply_message", "read_messages"]],
    ["pídele a Viajeros que busque trenes", undefined],
  ])("a name that isn't a bot routes as before: %s", (text, expected) => {
    const r = routeIntent(text, withBus, TEAM);
    expect(r.skills.map((s) => s.id)).not.toEqual(["message_bot"]);
    if (expected) expect(r.skills.map((s) => s.id as string).sort()).toEqual([...expected].sort());
  });

  test("the roster decides, never a fixed list: once Ana is a bot, \"dile a Ana que...\" goes to her", () => {
    toBot("dile a Ana que busque recetas", roster("Ana", "Viajes"));
    expect(routeIntent("dile a Ana que busque recetas", withBus, roster("Viajes")).skills.map((s) => s.id as string).sort()).toEqual(["read_messages", "reply_message"]);
  });

  test("without message_bot on the menu, or without a roster, the same words route as before", () => {
    const without = withBus.filter((s) => s.id !== "message_bot");
    for (const text of ["dile a Recetas que busque una receta con arroz", "ask Viajes to find a train"]) {
      expect(routeIntent(text, without, TEAM).skills.map((s) => s.id)).not.toContain("message_bot");
      expect(routeIntent(text, withBus, CLOCK).skills.map((s) => s.id)).not.toEqual(["message_bot"]);
    }
  });

  // #198: more ways to hand work to a bot, so another hint's words ("let X know" is a reply, "qué hay de nuevo" the
  // messages catch-up) don't take the request instead.
  test.each([
    "let Recetas know we have guests on Sunday",
    "please let Viajes know the flight moved to Friday",
    "ping Noticias for the morning headlines",
    "check with Viajes whether there are trains on Monday",
    "remind Recetas to plan lunch for Sunday",
    "send Viajes a message to look for hotels in Quito",
    "pass this to Recetas: dinner for six on Saturday",
    "que Noticias me diga los titulares de hoy",
    "Hermit, que Viajes revise qué hay de nuevo en vuelos",
    "quiero que Viajes busque vuelos a Quito",
    "necesito que Recetas me arme el menú de la semana",
    "haz que Noticias revise los titulares",
    "cuéntale a Recetas que el sábado somos seis",
    "hazle saber a Viajes que el vuelo cambió",
    "consúltale a Viajes si hay trenes el lunes",
    "pásale a Recetas la lista del súper",
    "recuérdale a Viajes que revise el hotel",
  ])("#198 routes to message_bot: %s", (text) => toBot(text));

  test.each([
    ["let Ana know I'm running late", ["reply_message", "read_messages"]],
    ["let me know when Viajes is done", undefined],
    ["que Ana me llame mañana", undefined],
    ["creo que Viajes es muy útil", undefined],
    ["¿sabes que Noticias ya terminó?", undefined],
    ["¿que Noticias me cuente algo?", undefined],
    ["cuéntale a Ana que llego tarde", undefined],
    ["qué hay de nuevo", ["read_messages"]],
  ])("#198 not a handoff: %s", (text, expected) => {
    const r = routeIntent(text, withBus, TEAM);
    expect(r.skills.map((s) => s.id)).not.toEqual(["message_bot"]);
    if (expected) expect(r.skills.map((s) => s.id as string).sort()).toEqual([...expected].sort());
  });

  test("a bot named in passing is not a handoff", () => {
    for (const text of ["¿qué hizo Viajes ayer?", "Viajes me ayudó mucho", "recuérdame mañana a las 9 hablar con Recetas"]) {
      expect(routeIntent(text, withBus, TEAM).skills.map((s) => s.id), text).not.toEqual(["message_bot"]);
    }
  });
});

describe("propose_routine (#98): work on a schedule code can read routes to it, and reminders stay reminders", () => {
  const CLOCK = { now: Date.UTC(2026, 10, 12, 15), timeZone: "America/Costa_Rica" };
  const withRoutine = [...firstWinSkills, ...webSkills, ...mailSkillDefs, ...intentSkills, createBotDef, proposeRoutineDef];
  const withoutRoutine = withRoutine.filter((s) => s.id !== "propose_routine");
  const toRoutine = (text: string) => expect(routeIntent(text, withRoutine, CLOCK)).toMatchObject({ skills: [{ id: "propose_routine" }], force: true });

  test.each([
    "revisa los precios cada hora",
    "revisa mi bandeja cada mañana",
    "todos los días a las 8 búscame noticias de tecnología",
    "fijate cada hora si bajó el vuelo",
    "cada 2 horas mira el precio del boleto a Lisboa",
    "de lunes a viernes a las 9 resume mis correos",
    "los fines de semana a las 10 busca planes para la familia",
    "check prices every hour",
    "every morning, check my inbox",
    "every Friday, summarize my week",
    "look for cheap flights to Lisbon every day at 8",
    "on weekdays at 9 read the headlines",
  ])("routes to propose_routine: %s", (text) => toRoutine(text));

  test.each([
    ["recuérdame mañana a las 8 llamar al banco", ["remind"]],
    ["recuérdame todos los días a las 8 tomar la pastilla", ["remind"]],
    ["remind me every morning to drink water", ["remind"]],
    ["remind me on Monday at 9 to call Ana", ["remind"]],
    ["pon una alarma todos los días a las 7", ["set_alarm"]],
    ["anota que los lunes tengo yoga", ["remember"]],
  ])("a reminder, an alarm or a note keeps its route: %s", (text, expected) => {
    expect(routeIntent(text, withRoutine, CLOCK).skills.map((s) => s.id)).toEqual(expected);
  });

  test.each([
    "¿qué tengo todos los lunes?",
    "what do I have every Monday?",
    "check prices on Monday",
    "revisa los precios mañana a las 8",
    "¿cada cuánto revisas los precios?",
    "hazme un bot que revise los precios cada hora",
  ])("a question, a one-off day or a new bot isn't a routine: %s", (text) => {
    expect(routeIntent(text, withRoutine, CLOCK).skills.map((s) => s.id)).not.toEqual(["propose_routine"]);
  });

  test("without propose_routine on the menu, the words route as before", () => {
    const route = (text: string, offered: typeof withRoutine) => routeIntent(text, offered, CLOCK).skills.map((s) => s.id as string);
    expect(route("revisa mi bandeja cada mañana", withoutRoutine)).toEqual(["mail_list"]);
    expect(route("check prices every hour", withoutRoutine)).not.toContain("propose_routine");
    expect(route("recuérdame mañana a las 8 llamar al banco", withRoutine)).toEqual(route("recuérdame mañana a las 8 llamar al banco", withoutRoutine));
  });
});
