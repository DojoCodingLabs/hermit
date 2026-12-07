// Dev-only: every shot the gallery shows. `route` is the expo-router name; `variant` picks the sample data for one
// state (src/fake); `params` are the route params; `act` taps through to a state before the picture.
const both = ["light", "dark"];

/**
 * Core screens: light and dark, es-419 and English. Every other screen: light and dark, es-419.
 * The chat was the app's "index" until the roster took the home (HM-BOT-01): a shot of any other id still written with
 * route "index" is Hermit's chat, so it moves to route "chat" with `bot: "hermit"` and keeps its file name.
 */
const hermitChat = (s) => {
  if (s.route !== "index" || s.id.startsWith("HM-BOT-01")) return s;
  const file = s.file ?? "index" + (s.variant ? `-${s.variant}` : "");
  const params = s.params;
  return { ...s, route: "chat", file, params: (lang) => ({ bot: "hermit", ...(typeof params === "function" ? params(lang) : params ?? {}) }) };
};
const shot = (langs) => (s) => {
  const c = hermitChat(s);
  return { themes: both, langs, ...c, file: c.file ?? c.route.replace(/\//g, "-") + (c.variant ? `-${c.variant}` : "") };
};
const core = shot(["es-419", "en"]);
const other = shot(["es-419"]);

const tap = (label) => async (page) => {
  await page.getByText(label, { exact: true }).first().click({ timeout: 5000 });
  await page.waitForTimeout(500);
};
const openModePicker = async (page) => {
  await page.getByLabel(/^(Cómo actúa|How it acts):/).first().click({ timeout: 5000 });
  await page.waitForTimeout(700);
};
const pickMode = async (page, name) => {
  await page.getByRole("radio", { name }).first().click({ timeout: 5000 });
  await page.waitForTimeout(700);
};
const toRoutines = async (page) => {
  await page.getByText(/^(Rutinas|Routines)$/).first().scrollIntoViewIfNeeded({ timeout: 5000 });
  await page.waitForTimeout(400);
};
/** Types a routine's words in the shot's language; the screen reads them back as they are typed. */
const typeRoutine = (words) => async (page) => {
  const lang = new URL(page.url()).searchParams.get("lang") ?? "es-419";
  const field = page.getByLabel(/^(Qué hacer y cuándo|What to do and when)$/).first();
  await field.scrollIntoViewIfNeeded({ timeout: 5000 });
  await field.fill(words[lang]);
  await page.waitForTimeout(600);
};
const startTask = tap(/^(Empezar|Start)$/);
/** Q155: the request, in the language of the shot (params may be a function of the language). */
const recipeAsk = (lang) => ({ say: lang === "en" ? "Give me a recipe for rice pudding" : "Dame una receta de arroz con leche" });

export const shots = [
  // Core
  // HM-BOT-01 and HM-BOT-02: the roster is home; the chat is one bot's.
  core({ id: "HM-BOT-01", name: "HM-BOT-01 Roster", route: "index", file: "bot-roster" }),
  core({ id: "HM-BOT-01", name: "HM-BOT-01 Roster, searching", route: "index", file: "bot-roster-search", act: async (page) => {
    await page.getByLabel(/^(Buscar|Search)$/).first().click({ timeout: 5000 });
    await page.getByLabel(/^(Buscar bots|Search bots)$/).first().fill("gen");
    await page.waitForTimeout(600);
  } }),
  core({ id: "HM-BOT-01", name: "HM-BOT-01 Roster, hidden open", route: "index", variant: "modes", file: "bot-roster-hidden", act: tap(/^(Ocultos|Hidden)$/) }),
  other({ id: "HM-BOT-01", name: "HM-BOT-01 Roster, Hermit alone", route: "index", variant: "empty", file: "bot-roster-empty" }),
  other({ id: "HM-BOT-01", name: "HM-BOT-01 Roster, press and hold (pin or hide)", route: "index", file: "bot-roster-actions", act: async (page) => {
    const box = await page.getByLabel(/^Noticias/).first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    await page.waitForTimeout(600);
  } }),
  // #102: each status and the unread badge; a hidden bot keeps working under Hidden; Mark as read on press and hold.
  core({ id: "HM-BOT-01", name: "HM-BOT-01 Roster with each status and unread counts", route: "index", variant: "states", file: "bot-roster-states" }),
  core({ id: "HM-BOT-01", name: "HM-BOT-01 A hidden bot still working, under Hidden", route: "index", variant: "states", file: "bot-roster-states-hidden", act: tap(/^(Ocultos|Hidden)$/) }),
  core({ id: "HM-BOT-01", name: "HM-BOT-01 Press and hold: Mark as read", route: "index", variant: "states", file: "bot-roster-markread", act: async (page) => {
    const box = await page.getByLabel(/^Precios/).first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    await page.waitForTimeout(600);
  } }),
  core({ id: "HM-BOT-04", name: "HM-BOT-04 The Notifications row", route: "bot-settings", params: { bot: "b1" }, file: "bot-settings-notify", act: async (page) => {
    await page.getByText(/^(Notificaciones|Notifications)$/).first().scrollIntoViewIfNeeded({ timeout: 5000 });
    await page.waitForTimeout(400);
  } }),
  other({ id: "HM-BOT-02", name: "HM-BOT-02 Hermit's first run in Auto (the chip stays in the bar)", route: "chat", variant: "hermit-auto", params: { bot: "hermit" }, file: "bot-chat-hermit-auto-empty" }),
  core({ id: "HM-BOT-02", name: "HM-BOT-02 Bot chat (Precios)", route: "chat", params: { bot: "b1" }, file: "bot-chat-precios" }),
  // #94: result cards (code's facts only) in the chat that asked, and a bot's own result, quoted and marked, in its chat.
  core({ id: "HM-BOT-02", name: "HM-BOT-02 Result cards in Hermit's chat", route: "chat", variant: "results", params: { bot: "hermit" }, file: "bot-chat-results" }),
  core({ id: "HM-BOT-02", name: "HM-BOT-02 A bot's own result, marked, in its chat", route: "chat", variant: "results", params: { bot: "b1" }, file: "bot-chat-results-own" }),
  // #93: each chain of handoffs folded into one line of code's words in both bots' chats; a tap opens the chain.
  core({ id: "HM-BOT-02", name: "HM-BOT-02 Folded handoffs in Hermit's chat", route: "chat", variant: "handoffs", params: { bot: "hermit" }, file: "bot-chat-handoffs" }),
  core({ id: "HM-BOT-02", name: "HM-BOT-02 A folded handoff in the other bot's chat", route: "chat", variant: "handoffs", params: { bot: "b1" }, file: "bot-chat-handoffs-other" }),
  core({ id: "HM-BOT-02", name: "HM-BOT-02 A folded handoff, opened", route: "chat", variant: "handoffs", params: { bot: "hermit" }, file: "bot-chat-handoffs-thread", act: async (page) => {
    await page.getByLabel(/^(3 mensajes con Precios|3 messages with Precios)\./).first().click({ timeout: 5000 });
    await page.waitForTimeout(900);
  } }),
  core({ id: "HM-BOT-02", name: "HM-BOT-02 Bot chat in Don't ask (red chip)", route: "chat", variant: "modes", params: { bot: "b3" }, file: "bot-chat-dontask" }),
  core({ id: "HM-BOT-02", name: "HM-BOT-02 Bot chat with a suggestion card and a payment note (#92)", route: "chat", variant: "cards", params: { bot: "b1" }, file: "bot-chat-cards" }),
  other({ id: "HM-BOT-02", name: "HM-BOT-02 Bot chat in Auto (amber chip)", route: "chat", variant: "modes", params: { bot: "b2" }, file: "bot-chat-auto" }),
  other({ id: "HM-BOT-02", name: "HM-BOT-02 Bot chat, nothing said yet", route: "chat", variant: "bot-empty", params: { bot: "b1" }, file: "bot-chat-empty" }),
  other({ id: "HM-BOT-02", name: "HM-BOT-02 Bot chat, the menu", route: "chat", params: { bot: "b1" }, file: "bot-chat-menu", act: async (page) => { await page.getByLabel(/^(Abrir el menú|Open the menu)$/).first().click({ timeout: 5000 }); await page.waitForTimeout(600); } }),
  other({ id: "HM-BOT-02", name: "HM-BOT-02 Bot chat, older chats", route: "chat", params: { bot: "b1" }, file: "bot-chat-older", act: async (page) => {
    await page.getByLabel(/^(Abrir el menú|Open the menu)$/).first().click({ timeout: 5000 });
    await page.waitForTimeout(500);
    await page.getByText(/^(Chats anteriores|Older chats)$/).first().click({ timeout: 5000 });
    await page.waitForTimeout(600);
  } }),
  // HM-BOT-05 (#95): a group chat (code's lines for who wasn't asked, an OK waiting in a bot's chat, and "name one"), its
  // first look, one left with fewer than 2 bots, the @ suggestions, the member picker, and the roster's group rows.
  core({ id: "HM-BOT-05", name: "HM-BOT-05 Group chat", route: "group", params: { id: "g1" }, file: "bot-group" }),
  core({ id: "HM-BOT-05", name: "HM-BOT-05 Group chat, nothing said yet", route: "group", variant: "group-empty", params: { id: "g1" }, file: "bot-group-empty" }),
  core({ id: "HM-BOT-05", name: "HM-BOT-05 Group chat, @ offers the members", route: "group", params: { id: "g1" }, file: "bot-group-mention", act: async (page) => {
    await page.getByLabel(/^(Escribe al grupo|Write to the group)/).first().fill("@");
    await page.waitForTimeout(500);
  } }),
  core({ id: "HM-BOT-05", name: "HM-BOT-05 Group left with fewer than 2 bots", route: "group", params: { id: "g2" }, file: "bot-group-toofew" }),
  core({ id: "HM-BOT-05", name: "HM-BOT-05 Member picker", route: "group-new", file: "bot-group-new", act: async (page) => {
    for (const name of ["Precios", "Recetas"]) await page.getByRole("checkbox", { name }).first().click({ timeout: 5000 });
    await page.waitForTimeout(400);
  } }),
  core({ id: "HM-BOT-01", name: "HM-BOT-01 Roster with group chats", route: "index", file: "bot-roster-groups", act: async (page) => {
    await page.getByText(/^(Grupos|Groups)$/).first().scrollIntoViewIfNeeded({ timeout: 5000 });
    await page.waitForTimeout(400);
  } }),
  core({ id: "HM-BOT-01", name: "HM-BOT-01 The create action: a bot or a group", route: "index", file: "bot-roster-create", act: async (page) => {
    await page.getByLabel(/^(Crear un bot|Create a bot)$/).first().click({ timeout: 5000 });
    await page.waitForTimeout(700);
  } }),
  // HM-BOT-03, HM-BOT-04, HM-CHAT-01: a new bot, a bot's settings, and Hermit's proposal card in the chat.
  core({ id: "HM-BOT-03", name: "HM-BOT-03 New bot, templates", route: "bot-new", file: "bot-new-templates" }),
  other({ id: "HM-BOT-03", name: "HM-BOT-03 New bot, a template filled in", route: "bot-new", file: "bot-new-template-form", act: tap(/^(Viajes|Travel)$/) }),
  core({ id: "HM-BOT-03", name: "HM-BOT-03 From Hermit's proposal", route: "bot-new", params: { offer: "o1" }, file: "bot-new-proposal" }),
  core({ id: "HM-BOT-03", name: "HM-BOT-03 A tainted proposal", route: "bot-new", params: { offer: "o2" }, file: "bot-new-tainted" }),
  other({ id: "HM-BOT-03", name: "HM-BOT-03 A proposal that needs the fingerprint", route: "bot-new", params: { offer: "o3" }, file: "bot-new-fingerprint" }),
  other({ id: "HM-BOT-03", name: "HM-BOT-03 The mode choice", route: "bot-new", params: { offer: "o1" }, file: "bot-new-mode", act: async (page) => {
    await page.getByLabel(/^(Cómo actúa|How it acts):/).first().click({ timeout: 5000 });
    await page.waitForTimeout(700);
  } }),
  // HM-BOT-04's mode picker and its two warnings, from a bot's settings (the global mode in Settings opens the same sheet).
  core({ id: "HM-BOT-04", name: "HM-BOT-04 Mode picker", route: "bot-settings", params: { bot: "b1" }, file: "bot-mode-picker", act: openModePicker }),
  core({ id: "HM-BOT-04", name: "HM-BOT-04 Auto sheet", route: "bot-settings", params: { bot: "b1" }, file: "bot-mode-auto", act: async (page) => { await openModePicker(page); await pickMode(page, /^Auto/); } }),
  core({ id: "HM-BOT-04", name: "HM-BOT-04 Don't ask sheet (red)", route: "bot-settings", params: { bot: "b1" }, file: "bot-mode-dontask", act: async (page) => { await openModePicker(page); await pickMode(page, /^(Sin preguntar|Don't ask)/); } }),
  other({ id: "HM-BOT-04", name: "HM-BOT-04 Don't ask sheet for a bot's own mode, also under a global Don't ask (own-mode rule)", route: "bot-settings", variant: "global-dontask", params: { bot: "b1" }, file: "bot-mode-dontask-own", act: async (page) => { await openModePicker(page); await pickMode(page, /^(Sin preguntar|Don't ask)/); } }),
  other({ id: "HM-BOT-04", name: "HM-BOT-04 A busy bot is named (its reset refused while its turn runs)", route: "bot-settings", variant: "busy", params: { bot: "b1" }, file: "bot-settings-busy", act: async (page) => {
    await page.getByText(/^(Reiniciar conversación|Reset conversation)$/).first().click({ timeout: 5000 });
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: /^(Reiniciar conversación|Reset conversation)$/ }).last().click({ timeout: 5000 });
    await page.waitForTimeout(800);
  } }),
  other({ id: "HM-BOT-04", name: "HM-BOT-04 Don't ask sheet, the word typed", route: "bot-settings", params: { bot: "b1" }, file: "bot-mode-dontask-typed", act: async (page) => {
    await openModePicker(page);
    await pickMode(page, /^(Sin preguntar|Don't ask)/);
    await page.getByLabel(/^(Escribe entiendo para seguir|Type I understand to continue)/).first().fill("entiendo");
    await page.waitForTimeout(400);
  } }),
  core({ id: "HM-SET-01", name: "HM-SET-01 Settings with the bots' mode", route: "settings", file: "settings-bot-mode", act: async (page) => {
    await page.getByText(/^(Permisos de los bots|Bot permissions)$/).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
  } }),
  core({ id: "HM-SET-01", name: "HM-SET-01 Settings with Bots can message each other", route: "settings", file: "settings-bot-messages", act: async (page) => {
    await page.getByText(/^(Los bots pueden escribirse|Bots can message each other)$/).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
  } }),
  other({ id: "HM-SET-01", name: "HM-SET-01 Bots can message each other, off", route: "settings", variant: "messages-off", file: "settings-bot-messages-off", act: async (page) => {
    await page.getByText(/^(Los bots pueden escribirse|Bots can message each other)$/).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
  } }),
  core({ id: "HM-BOT-01", name: "HM-BOT-01 Roster with mode chips", route: "index", variant: "modes", file: "bot-roster-modes" }),
  other({ id: "HM-BOT-03", name: "HM-BOT-03 The proposal is gone", route: "bot-new", params: { offer: "zz" }, file: "bot-new-gone" }),
  core({ id: "HM-BOT-04", name: "HM-BOT-04 Bot settings", route: "bot-settings", params: { bot: "b1" }, file: "bot-settings" }),
  other({ id: "HM-BOT-04", name: "HM-BOT-04 Bot settings in Auto", route: "bot-settings", variant: "modes", params: { bot: "b2" }, file: "bot-settings-auto" }),
  other({ id: "HM-BOT-04", name: "HM-BOT-04 Hermit's settings", route: "bot-settings", params: { bot: "hermit" }, file: "bot-settings-hermit" }),
  other({ id: "HM-BOT-04", name: "HM-BOT-04 Delete confirmation", route: "bot-settings", params: { bot: "b1" }, file: "bot-settings-delete", act: async (page) => {
    await page.getByText(/^(Eliminar bot|Delete bot)$/).first().click({ timeout: 5000 });
    await page.waitForTimeout(700);
  } }),
  other({ id: "HM-BOT-04", name: "HM-BOT-04 Reset confirmation", route: "bot-settings", params: { bot: "b1" }, file: "bot-settings-reset", act: async (page) => {
    await page.getByText(/^(Reiniciar conversación|Reset conversation)$/).first().click({ timeout: 5000 });
    await page.waitForTimeout(700);
  } }),
  other({ id: "HM-BOT-04", name: "HM-BOT-04 A flash after a change (conversation reset)", route: "bot-settings", params: { bot: "b1" }, file: "bot-settings-flash", act: async (page) => {
    await page.getByText(/^(Reiniciar conversación|Reset conversation)$/).first().click({ timeout: 5000 });
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: /^(Reiniciar conversación|Reset conversation)$/ }).last().click({ timeout: 5000 });
    await page.waitForTimeout(800);
  } }),
  other({ id: "HM-BOT-04", name: "HM-BOT-04 A refusal in code's words (too many pins)", route: "bot-settings", params: { bot: "b3" }, file: "bot-settings-refused", act: async (page) => {
    await page.getByText(/^(Fijar arriba|Pin to the top)$/).first().click({ timeout: 5000 });
    await page.waitForTimeout(700);
  } }),
  // #97: routines on HM-BOT-04 and HM-BOT-03: the line said back, a run history, words read back, and words with no schedule.
  core({ id: "HM-BOT-04", name: "HM-BOT-04 Routines (the line said back, Active, Test, a pause)", route: "bot-settings", params: { bot: "b1" }, file: "bot-routines", act: toRoutines }),
  core({ id: "HM-BOT-04", name: "HM-BOT-04 A routine's recent runs (a failure says why, tests marked)", route: "bot-settings", params: { bot: "b1" }, file: "bot-routine-runs", act: async (page) => {
    await toRoutines(page);
    await page.getByRole("button", { name: /^(Últimas ejecuciones|Recent runs)$/ }).nth(1).click({ timeout: 5000 });
    await page.waitForTimeout(800);
  } }),
  core({ id: "HM-BOT-04", name: "HM-BOT-04 A routine typed, read back before it is saved", route: "bot-settings", params: { bot: "b1" }, file: "bot-routine-preview", act: typeRoutine({ "es-419": "Revisa el envío gratis de lunes a viernes a las 9", en: "Check free shipping weekdays at 9" }) }),
  core({ id: "HM-BOT-04", name: "HM-BOT-04 A routine that couldn't be read", route: "bot-settings", params: { bot: "b1" }, file: "bot-routine-cant-parse", act: typeRoutine({ "es-419": "Revisa los precios de vez en cuando", en: "Check the prices now and then" }) }),
  core({ id: "HM-BOT-03", name: "HM-BOT-03 Routines before Create", route: "bot-new", params: { offer: "o1" }, file: "bot-new-routines", act: async (page) => {
    await typeRoutine({ "es-419": "Cada mañana revisa las ofertas nuevas", en: "Every morning check the new deals" })(page);
    await page.getByRole("button", { name: /^(Guardar rutina|Save routine)$/ }).first().click({ timeout: 5000 });
    await page.waitForTimeout(500);
    await typeRoutine({ "es-419": "Los viernes junta los cupones", en: "On Fridays gather the coupons" })(page);
  } }),
  core({ id: "HM-CHAT-01", name: "HM-CHAT-01 Hermit's report on its bots after the catch-up, with a check-in (#100)", route: "chat", variant: "report", params: (lang) => ({ bot: "hermit", say: lang === "en" ? "What's new?" : "¿Qué hay de nuevo?" }), wait: 1800, file: "bot-report" }),
  core({ id: "HM-CHAT-01", name: "HM-CHAT-01 The offer of a bot for a request with a schedule (#100)", route: "chat", variant: "offer", params: (lang) => ({ bot: "hermit", say: lang === "en" ? "Remind me to check the weather every morning" : "Recuérdame revisar el clima cada mañana" }), wait: 1800, file: "bot-offer" }),
  core({ id: "HM-CHAT-01", name: "HM-CHAT-01 A bot proposal card", route: "chat", variant: "proposal", params: (lang) => ({ bot: "hermit", say: lang === "en" ? "Make me a bot that compares prices" : "Créame un bot que compare precios" }), wait: 1800, file: "bot-proposal-card" }),
  core({ id: "HM-CHAT-01", name: "HM-CHAT-01 A routine proposal card in a bot's chat (#98)", route: "chat", variant: "routine-proposal", params: (lang) => ({ bot: "b1", say: lang === "en" ? "Check moka pot prices every hour" : "Revisa los precios de cafeteras cada hora" }), wait: 1800, file: "routine-proposal-card" }),
  core({ id: "HM-CHAT-01", name: "HM-CHAT-01 A routine proposal card drafted after reading outside text (#98)", route: "chat", variant: "routine-proposal-tainted", params: (lang) => ({ bot: "b1", say: lang === "en" ? "Look for deals on that page every day at 8" : "Busca ofertas en esa página todos los días a las 8" }), wait: 1800, file: "routine-proposal-card-tainted" }),
  core({ id: "HM-BOT-04", name: "HM-BOT-04 Edit from a routine proposal card: its words in the field (#98)", route: "bot-settings", params: { bot: "b1", routineOffer: "ro1" }, file: "routine-proposal-edit", act: async (page) => {
    await page.getByText(/^(Guardar rutina|Save routine)$/).first().scrollIntoViewIfNeeded({ timeout: 5000 });
    await page.waitForTimeout(400);
  } }),
  core({ id: "HM-BOT-04", name: "HM-BOT-04 Review of a tainted routine proposal: confirm before it's saved (#98)", route: "bot-settings", params: { bot: "b1", routineOffer: "ro2" }, file: "routine-proposal-review", act: async (page) => {
    await page.getByText(/^(Guardar rutina|Save routine)$/).first().scrollIntoViewIfNeeded({ timeout: 5000 });
    await page.waitForTimeout(400);
  } }),
  other({ id: "HM-CHAT-01", name: "HM-CHAT-01 A bot proposal card, drafted after reading outside text (only Review)", route: "chat", variant: "proposal-tainted", params: (lang) => ({ bot: "hermit", say: lang === "en" ? "Set up a bot for that page" : "Arma un bot para esa página" }), wait: 1800, file: "bot-proposal-card-tainted" }),
  core({ id: "HM-CHAT-01", name: "Chat, a kept conversation", route: "index", mockup: "chat-conversation" }),
  core({ id: "HM-CHAT-01", name: "Chat, first run (empty)", route: "index", variant: "empty", mockup: "chat-empty" }),
  core({ id: "HM-CHAT-01", name: "Chat, Hermit working (live status and reasoning)", route: "index", variant: "working", params: { say: "¿Hasta qué hora abre la farmacia de Irarrázaval?" }, wait: 4200, mockup: "chat-working" }),
  core({ id: "HM-CHAT-01", name: "Chat, a payment the network confirmed (receipt card)", route: "index", variant: "paid", params: { say: "Mándale 20 dólares a Ana" }, wait: 1500 }),
  core({ id: "HM-CHAT-01", name: "Chat, a payment a cap refused (coral card, Q144)", route: "index", variant: "refused", params: { say: "Mándale 40 dólares a Ana" }, wait: 1500, mockup: "approval-blocked-inline" }),
  // Q155: long answers when asked, and never cut silently. The user's words in the shot's own language.
  core({ id: "HM-CHAT-01", name: "Chat, a long answer when asked (a recipe, drawn as structure)", route: "index", variant: "long", params: recipeAsk, wait: 1800 }),
  core({ id: "HM-CHAT-01", name: "Chat, a long answer still streaming (Stop in the composer)", route: "index", variant: "long-streaming", params: recipeAsk, wait: 1800 }),
  core({ id: "HM-CHAT-01", name: "Chat, a reply cut at its cap (the cut line and Seguir)", route: "index", variant: "cut", params: recipeAsk, wait: 1800 }),
  core({ id: "HM-CHAT-01", name: "Chat, Seguir writing the next part into the same bubble", route: "index", variant: "continuing", params: recipeAsk, wait: 1800, act: tap(/^(Seguir|Continue)$/) }),
  core({ id: "HM-CHAT-01", name: "Chat, Seguir found nothing new (the reply is whole, and says so)", route: "index", variant: "nothing-more", params: recipeAsk, wait: 1800, act: tap(/^(Seguir|Continue)$/) }),
  core({ id: "HM-CHAT-01", name: "Chat, a reply the user stopped (its words kept, Seguir)", route: "index", variant: "stopped", params: recipeAsk, wait: 1800 }),
  core({ id: "HM-APPR-02", name: "Approval sheet, a payment", route: "index", variant: "pay", note: "The sheet is a Modal mounted by the chat; on the phone it opens over whatever screen is on top.", mockup: "approval-pay" }),
  other({ id: "HM-APPR-02", name: "Approval sheet, a payment, details open", route: "index", variant: "pay", file: "index-pay-details", act: tap(/^(Ver detalles|Show details)$/), mockup: "approval-pay-details" }),
  other({ id: "HM-APPR-02", name: "Approval sheet, a payment to a typed address (shown whole)", route: "index", variant: "pay-typed" }),
  core({ id: "HM-APPR-02", name: "Approval sheet, a site's x402 price (pay_merchant)", route: "index", variant: "merchant" }),
  core({ id: "HM-APPR-01", name: "Approval sheet, a password (web task sign-in)", route: "index", variant: "credential", note: "The sign-in step of a web task (FILL_LOGIN): the recipe's name, the site and the vault login.", mockup: "approval-credential" }),
  core({ id: "HM-ONB-01", name: "Welcome", route: "welcome", mockup: "onb-welcome" }),
  core({ id: "HM-PAY-01", name: "Wallet", route: "wallet", mockup: "wallet-home" }),
  core({ id: "HM-PAY-03", name: "Wallet transactions", route: "wallet-history", mockup: "wallet-history" }),
  core({ id: "HM-PAY-05", name: "Spending caps and payees", route: "wallet-caps", mockup: "wallet-caps" }),
  core({ id: "HM-WEB-02", name: "Web tasks, saved list", route: "browser" }),
  core({ id: "HM-WEB-02", name: "Web task, the plan", route: "browser", variant: "plan", params: { recipe: "farmacia" }, mockup: "web-plan" }),
  core({ id: "HM-WEB-02", name: "Web task, running", route: "browser", variant: "running", params: { recipe: "farmacia" }, act: startTask }),
  core({ id: "HM-SET-01", name: "Settings", route: "settings", mockup: "settings-root" }),
  // #101: usage by bot, from Settings: model time per bot, today and the week, chat apart from background; no battery
  // number until a phone measured it.
  core({ id: "HM-SET-01", name: "HM-SET-01 Settings with Bot usage", route: "settings", file: "settings-bot-usage", act: async (page) => {
    await page.getByText(/^(Uso de los bots|Bot usage)$/).first().scrollIntoViewIfNeeded({ timeout: 5000 });
    await page.waitForTimeout(400);
  } }),
  core({ id: "HM-SET-01", name: "HM-SET-01 Bot usage", route: "bot-usage", file: "bot-usage" }),
  other({ id: "HM-SET-01", name: "HM-SET-01 Bot usage, Hermit alone with nothing yet", route: "bot-usage", variant: "empty", file: "bot-usage-empty" }),
  core({ id: "HM-SET-10", name: "HM-SET-10 Device lab, ready", route: "device-lab", file: "device-lab-ready" }),
  core({ id: "HM-SET-10", name: "HM-SET-10 Device lab, battery saver on", route: "device-lab", variant: "battery", file: "device-lab-battery" }),
  core({ id: "HM-SET-10", name: "HM-SET-10 Device lab, no model yet", route: "device-lab", variant: "fresh", file: "device-lab-no-model" }),
  core({ id: "HM-SET-10", name: "HM-SET-10 Device lab, a run in progress", route: "device-lab", variant: "running", file: "device-lab-running", act: tap(/^(Empezar la prueba|Start the lab)$/) }),
  core({ id: "HM-SET-10", name: "HM-SET-10 Device lab, the finished report", route: "device-lab", file: "device-lab-report", act: async (page) => {
    await tap(/^(Empezar la prueba|Start the lab)$/)(page);
    await page.getByText(/^(Tu informe|Your report)$/).first().waitFor({ timeout: 30000 });
    await page.waitForTimeout(500);
  } }),
  core({ id: "HM-SET-09", name: "What Hermit can use (Q147)", route: "use", mockup: "settings-use" }),
  core({ id: "HM-VAULT-01", name: "Vault, unlocked", route: "vault" }),
  core({ id: "HM-SET-02", name: "Privacy", route: "privacy", mockup: "settings-privacy" }),

  // 200% text (Android's largest font size), light, es-419: the hero screens still read, wrap and scroll.
  ...[
    { id: "HM-CHAT-01", name: "Chat at 200% text", route: "index", file: "index-x2" },
    { id: "HM-CHAT-01", name: "Chat, first run, at 200% text", route: "index", variant: "empty", file: "index-empty-x2" },
    { id: "HM-CHAT-01", name: "Chat, a long answer, at 200% text", route: "index", variant: "long", params: recipeAsk, wait: 1800, file: "index-long-x2" },
    { id: "HM-CHAT-01", name: "Chat, a reply cut at its cap, at 200% text", route: "index", variant: "cut", params: recipeAsk, wait: 1800, file: "index-cut-x2" },
    { id: "HM-APPR-02", name: "Approval sheet, a payment, at 200% text", route: "index", variant: "pay", file: "index-pay-x2" },
    { id: "HM-PAY-01", name: "Wallet at 200% text", route: "wallet", file: "wallet-x2" },
    { id: "HM-ONB-01", name: "Welcome at 200% text", route: "welcome", file: "welcome-x2" },
    // One per screen family of the polish round's second phase: a list, settings, a detail, a sheet, an empty state.
    { id: "HM-ACT-01", name: "Activity at 200% text", route: "activity", file: "activity-x2" },
    { id: "HM-SET-01", name: "Settings at 200% text", route: "settings", file: "settings-x2" },
    { id: "HM-ACT-02", name: "Activity entry at 200% text", route: "activity-entry", params: { seq: "41" }, file: "activity-entry-x2" },
    { id: "HM-APPR-01", name: "Approval sheet, a password, at 200% text", route: "index", variant: "credential", file: "index-credential-x2" },
    { id: "HM-MEM-01", name: "Memories, nothing saved yet, at 200% text", route: "memories", variant: "empty", file: "memories-empty-x2" },
    { id: "HM-REM-01", name: "Reminders at 200% text", route: "reminders", file: "reminders-x2" },
    { id: "HM-CAL-02", name: "Calendar choice at 200% text", route: "calendar", file: "calendar-x2" },
    { id: "HM-MSG-01", name: "Messages at 200% text", route: "messages", file: "messages-x2" },
    { id: "HM-MAIL-01", name: "Email accounts at 200% text", route: "mail", file: "mail-x2" },
    { id: "HM-VAULT-01", name: "Vault at 200% text", route: "vault", file: "vault-x2" },
    { id: "HM-MEM-01", name: "Memories at 200% text", route: "memories", file: "memories-x2" },
    { id: "HM-NIGHT-01", name: "Night shift at 200% text", route: "night", file: "night-x2" },
    { id: "HM-NIGHT-02", name: "Morning briefing at 200% text", route: "briefing", file: "briefing-x2" },
  ].map((x) => ({ ...other({ ...x, fontScale: 2 }), themes: ["light"] })),

  // Chat and approvals, more states
  other({ id: "HM-CHAT-01", name: "Chat, a reply from a web page", route: "index", variant: "reply", params: { say: "¿Hasta qué hora abre la farmacia de Irarrázaval?" }, wait: 2200, mockup: "chat-web-reply" }),
  // The sheets family of the polish round's second phase: an info sheet, and a sheet's own info.
  other({ id: "HM-PAY-01", name: "Wallet, about this wallet (an info sheet)", route: "wallet", variant: "info", act: async (page) => { await page.getByLabel(/^(Sobre esta billetera|About this wallet)$/).first().click({ timeout: 5000 }); await page.waitForTimeout(700); } }),
  other({ id: "HM-APPR-01", name: "Approval sheet, a password, how it works", route: "index", variant: "credential", file: "index-credential-info", act: async (page) => { await page.waitForTimeout(600); await page.getByLabel(/^(Cómo funciona esta aprobación|How this approval works)$/).first().click({ timeout: 5000 }); await page.waitForTimeout(700); } }),
  other({ id: "HM-CHAT-01", name: "Chat, the menu", route: "index", variant: "menu", act: async (page) => { await page.getByLabel(/^(Abrir el menú|Open the menu)$/).first().click({ timeout: 5000 }); await page.waitForTimeout(500); } }),
  other({ id: "HM-APPR-01", name: "Approval sheet, a web search", route: "index", variant: "search" }),
  other({ id: "HM-APPR-01", name: "Approval sheet, a reply after reading messages (tainted)", route: "index", variant: "message", mockup: "approval-message" }),
  other({ id: "HM-CHAT-02", name: "Where Hermit runs", route: "where" }),
  other({ id: "HM-APPR-01", name: "Approval key", route: "approval-key" }),
  other({ id: "HM-APPR-01", name: "Approval key, not set up", route: "approval-key", variant: "none" }),
  other({ id: "HM-APPR-01", name: "Approval key, retired after a fingerprint change", route: "approval-key", variant: "lost" }),

  // Onboarding
  other({ id: "HM-ONB-02", name: "Language", route: "language", mockup: "onb-language" }),
  other({ id: "HM-ONB-03", name: "Model download", route: "download", variant: "fresh", mockup: "onb-download" }),
  other({ id: "HM-ONB-04", name: "Permissions", route: "permissions", mockup: "onb-permissions" }),
  other({ id: "HM-ONB-05", name: "Phone not supported", route: "unsupported", variant: "below" }),

  // Web
  other({ id: "HM-WEB-01", name: "Page reader", route: "web", params: { id: "p1" } }),
  other({ id: "HM-WEB-02", name: "Web task, paused to pay yourself", route: "browser", variant: "paused", params: { recipe: "farmacia" }, act: startTask }),
  other({ id: "HM-WEB-02", name: "Web task, done", route: "browser", variant: "done", params: { recipe: "farmacia" }, act: startTask, mockup: "web-done" }),
  other({ id: "HM-WEB-02", name: "Web task, record a new one", route: "browser", variant: "record", params: { record: "1" } }),
  other({ id: "HM-WEB-02", name: "Web tasks, none saved", route: "browser", variant: "empty" }),

  // Vault and forms
  other({ id: "HM-VAULT-01", name: "Vault, locked", route: "vault", variant: "vault_locked" }),
  other({ id: "HM-VAULT-01", name: "Vault, none yet", route: "vault", variant: "none" }),
  other({ id: "HM-VAULT-01", name: "Vault, key lost after a fingerprint change", route: "vault", variant: "lost" }),
  other({ id: "HM-VAULT-01", name: "Vault, no logins yet", route: "vault", variant: "empty" }),
  other({ id: "HM-VAULT-02", name: "Vault item", route: "vault-item", params: { id: "v4" } }),
  other({ id: "HM-VAULT-02", name: "Vault item, shown for 30 s", route: "vault-item", variant: "shown", params: { id: "v4" }, act: tap(/^(Mostrar con huella|Show with fingerprint)$/) }),
  other({ id: "HM-VAULT-02", name: "Vault item, add a login", route: "vault-item", variant: "add" }),
  other({ id: "HM-VAULT-03", name: "Import passwords", route: "vault-import" }),
  other({ id: "HM-VAULT-03", name: "Import passwords, the preview", route: "vault-import", variant: "preview", act: tap(/^(Elegir un archivo CSV|Choose a CSV file)$/) }),
  other({ id: "HM-VAULT-03", name: "Import passwords, done", route: "vault-import", variant: "done", act: async (page) => { await tap(/^(Elegir un archivo CSV|Choose a CSV file)$/)(page); await tap(/^(Importar \d+ con huella|Import \d+ with fingerprint)$/)(page); } }),
  other({ id: "HM-FORM-02", name: "Personal profile", route: "profile" }),
  other({ id: "HM-FORM-01", name: "Fill preview", route: "fill", params: { request: "r1" } }),
  other({ id: "HM-FORM-01", name: "Fill, a login (HM-APPR-01)", route: "fill", variant: "login", params: { request: "r1" } }),

  // Wallet, more
  other({ id: "HM-PAY-01", name: "Wallet, none yet", route: "wallet", variant: "none" }),
  other({ id: "HM-PAY-01", name: "Wallet, needs backup", route: "wallet", variant: "needs_backup" }),
  other({ id: "HM-PAY-02", name: "Recovery words", route: "wallet-words", params: { mode: "backup" } }),
  other({ id: "HM-PAY-02", name: "Recovery words, shown", route: "wallet-words", variant: "shown", params: { mode: "backup" }, act: tap("Mostrar las palabras") }),
  other({ id: "HM-PAY-02", name: "Recovery words, the check", route: "wallet-words", variant: "check", params: { mode: "backup" }, act: async (page) => { await tap("Mostrar las palabras")(page); await tap("Ya las anoté")(page); } }),
  other({ id: "HM-PAY-02", name: "Recovery words, restore a wallet", route: "wallet-words", variant: "restore", params: { mode: "restore" } }),
  other({ id: "HM-PAY-04", name: "Receive", route: "wallet-receive", mockup: "wallet-receive" }),

  // Settings
  other({ id: "HM-SET-01", name: "App lock screen", route: "settings", variant: "locked" }),
  other({ id: "HM-SET-03", name: "Delete everything, the wallet still holds money", route: "delete" }),
  other({ id: "HM-SET-03", name: "Delete everything, type the word", route: "delete", variant: "confirm", act: tap(/^(Entiendo, continuar|I understand, continue)$/) }),
  other({ id: "HM-SET-06", name: "Appearance", route: "appearance" }),
  core({ id: "HM-SET-08", name: "About", route: "about" }),

  // Activity, messages, memory, reminders, calendar
  other({ id: "HM-ACT-01", name: "Activity", route: "activity", mockup: "settings-activity" }),
  other({ id: "HM-ACT-03", name: "Activity, chain broken", route: "activity", variant: "broken", mockup: "settings-activity-broken" }),
  other({ id: "HM-ACT-02", name: "Activity entry", route: "activity-entry", params: { seq: "41" } }),
  other({ id: "HM-MSG-01", name: "Messages", route: "messages" }),
  other({ id: "HM-MEM-01", name: "Memories", route: "memories" }),
  other({ id: "HM-MEM-02", name: "One memory", route: "memory", params: { id: "6" } }),
  other({ id: "HM-MEM-01", name: "Memories, nothing saved yet", route: "memories", variant: "empty" }),
  other({ id: "HM-MEM-02", name: "One memory, saved by you", route: "memory", variant: "own", params: { id: "8" } }),
  other({ id: "HM-MSG-01", name: "Messages, none yet", route: "messages", variant: "empty" }),
  other({ id: "HM-MSG-01", name: "Messages, no notification access", route: "messages", variant: "forbidden" }),
  other({ id: "HM-REM-01", name: "Reminders", route: "reminders" }),
  other({ id: "HM-REM-01", name: "Reminders, none yet", route: "reminders", variant: "empty" }),
  other({ id: "HM-CAL-02", name: "Calendar choice", route: "calendar" }),
  other({ id: "HM-CAL-02", name: "Calendar choice, the chosen one is gone", route: "calendar", variant: "gone" }),
  other({ id: "HM-CAL-02", name: "Calendar choice, no calendar access", route: "calendar", variant: "forbidden" }),

  // Night shift
  other({ id: "HM-NIGHT-01", name: "Night shift", route: "night" }),
  other({ id: "HM-NIGHT-01", name: "Night shift, off", route: "night", variant: "off" }),
  other({ id: "HM-NIGHT-02", name: "Morning briefing", route: "briefing" }),
  core({ id: "HM-NIGHT-02", name: "Morning briefing with the bots' sections (#100)", route: "briefing", variant: "bots", file: "briefing-bots", act: async (page) => {
    await page.getByText(/^(Novedades de Precios|News from Precios)$/).first().scrollIntoViewIfNeeded({ timeout: 5000 });
    await page.waitForTimeout(400);
  } }),
  other({ id: "HM-NIGHT-02", name: "Morning briefing, none yet", route: "briefing", variant: "empty" }),

  // Connections
  other({ id: "HM-CONN-03", name: "MCP servers", route: "mcp" }),
  other({ id: "HM-CONN-03", name: "MCP sign-in coming back", route: "oauth/mcp", params: { code: "abc", state: "xyz" } }),
  other({ id: "HM-CONN-03", name: "MCP servers, none yet", route: "mcp", variant: "empty" }),
  other({ id: "HM-CONN-03", name: "MCP server, sign in on the service's page", route: "mcp", variant: "signin", params: { url: "https://mcp.linear.app/mcp" }, act: tap(/^(Revisar este servidor|Check this server)$/) }),
  other({ id: "HM-CONN-03", name: "MCP server, review its tools", route: "mcp", variant: "review", params: { url: "https://mcp.linear.app/mcp" }, act: tap(/^(Revisar este servidor|Check this server)$/) }),
  other({ id: "HM-CONN-04", name: "Connect a service", route: "connect" }),
  other({ id: "HM-CONN-04", name: "Connect a service, review a drafted connector", route: "connect", variant: "review", params: { request: "Bsale" }, act: tap(/^(Buscar cómo conectar|Find a way to connect)$/) }),
  other({ id: "HM-CONN-04", name: "Connect a service, it has its own MCP server", route: "connect", variant: "mcp", params: { request: "Notion" }, act: tap(/^(Buscar cómo conectar|Find a way to connect)$/) }),
  other({ id: "HM-CONN-04", name: "Connect a service, send me the docs", route: "connect", variant: "need_docs", params: { request: "Bsale" }, act: tap(/^(Buscar cómo conectar|Find a way to connect)$/) }),
  other({ id: "HM-CONN-05", name: "Sign-in options (relays)", route: "sign-in-options" }),
  other({ id: "HM-CONN-05", name: "Sign-in options, no relay yet", route: "sign-in-options", variant: "empty" }),

  // Email (SL-48, SL-49): every state of the HM-MAIL screens, the mail approval sheets, the chat's link, HM-CONN-05's own
  // client IDs, and email on Settings, What Hermit can use and Privacy. Every file name holds "mail": `node shoot.mjs mail`.
  core({ id: "HM-MAIL-01", name: "Email accounts", route: "mail" }),
  other({ id: "HM-MAIL-01", name: "Email accounts, none yet", route: "mail", variant: "empty" }),
  other({ id: "HM-MAIL-01", name: "Email accounts, one to sign in to again", route: "mail", variant: "signin" }),
  other({ id: "HM-MAIL-01", name: "Email accounts, no client ID yet (Gmail and Outlook disabled)", route: "mail", variant: "noclient" }),
  other({ id: "HM-MAIL-01", name: "Email accounts, just connected", route: "mail", variant: "connected" }),
  core({ id: "HM-MAIL-01", name: "Connect Gmail, the hand-off to the browser", route: "mail", variant: "handoff", act: tap(/^(Conectar Gmail|Connect Gmail)$/) }),
  other({ id: "HM-MAIL-01", name: "Connect Gmail, waiting for the browser", route: "mail", variant: "waiting" }),
  other({ id: "HM-MAIL-01", name: "Email accounts, couldn't load", route: "mail", variant: "error" }),
  core({ id: "HM-MAIL-01", name: "Other email (IMAP), the form", route: "mail", variant: "imapform", act: tap(/^(Otro correo \(IMAP\)|Other email \(IMAP\))$/) }),
  other({ id: "HM-MAIL-01", name: "Other email (IMAP), a refused app password (known servers filled in)", route: "mail", variant: "imapbad", act: async (page) => {
    await tap(/^(Otro correo \(IMAP\)|Other email \(IMAP\))$/)(page);
    const field = (label) => page.getByLabel(label).first();
    await field(/^(Dirección de correo|Email address)$/).fill("camila@fastmail.com");
    await field(/^(Dirección de correo|Email address)$/).blur();
    await field(/^(Contraseña de aplicación|App password)$/).fill("abcd efgh ijkl mnop");
    await page.waitForTimeout(300);
    await tap(/^(Conectar|Connect)$/)(page);
  } }),
  other({ id: "HM-MAIL-01", name: "Email accounts with an IMAP account", route: "mail", variant: "imap" }),
  other({ id: "HM-MAIL-01", name: "Email accounts, a build without IMAP", route: "mail", variant: "noimap" }),
  other({ id: "HM-MAIL-01", name: "Sign-in coming back (Google)", route: "oauth2redirect", file: "mail-oauth2redirect" }),
  core({ id: "HM-MAIL-02", name: "Messages in this summary", route: "mail-summary" }),
  other({ id: "HM-MAIL-02", name: "Messages in this summary, none", route: "mail-summary", variant: "empty" }),
  other({ id: "HM-MAIL-03", name: "Search results", route: "mail-search" }),
  other({ id: "HM-MAIL-03", name: "Search results, none", route: "mail-search", variant: "empty" }),
  core({ id: "HM-MAIL-03", name: "One email (message view)", route: "mail-message", params: { ref: "m2" } }),
  other({ id: "HM-MAIL-03", name: "One email, no longer at hand", route: "mail-message", variant: "gone", params: { ref: "m9" } }),
  other({ id: "HM-MAIL-03", name: "One email, couldn't open", route: "mail-message", variant: "error", params: { ref: "m2" } }),
  core({ id: "HM-MAIL-04", name: "Draft, written after reading email", route: "mail-draft" }),
  other({ id: "HM-MAIL-04", name: "Draft, edited on the phone", route: "mail-draft", variant: "edited" }),
  other({ id: "HM-MAIL-04", name: "Draft, an address that isn't one", route: "mail-draft", variant: "bad", act: tap(/^(Enviar|Send)$/) }),
  other({ id: "HM-MAIL-04", name: "Draft, sent", route: "mail-draft", variant: "sent", act: tap(/^(Enviar|Send)$/) }),
  other({ id: "HM-MAIL-04", name: "Draft, not sent (declined)", route: "mail-draft", variant: "declined", act: tap(/^(Enviar|Send)$/) }),
  other({ id: "HM-MAIL-04", name: "Draft, none yet", route: "mail-draft", variant: "empty" }),
  other({ id: "HM-APPR-01", name: "Approval sheet, read email", route: "index", variant: "mail-list", file: "index-mail-list" }),
  core({ id: "HM-APPR-01", name: "Approval sheet, send an email (a new recipient, after reading email)", route: "index", variant: "mail-send", file: "index-mail-send" }),
  other({ id: "HM-APPR-01", name: "Approval sheet, reply in the thread", route: "index", variant: "mail-reply", file: "index-mail-reply" }),
  other({ id: "HM-APPR-01", name: "Approval sheet, save a draft", route: "index", variant: "mail-draft", file: "index-mail-draft" }),
  other({ id: "HM-APPR-01", name: "Approval sheet, archive emails (the change named)", route: "index", variant: "mail-modify", file: "index-mail-modify" }),
  other({ id: "HM-CHAT-01", name: "Chat, an answer after reading email, linking the messages", route: "index", variant: "mail-chat", params: { say: "¿Tengo correos nuevos?" }, wait: 2200, file: "index-mail-chat" }),
  other({ id: "HM-CONN-05", name: "Sign-in options, your own Google client", route: "sign-in-options", variant: "own", file: "sign-in-options-mail-own" }),
  other({ id: "HM-CONN-05", name: "Sign-in options, no client ID yet", route: "sign-in-options", variant: "noclient", file: "sign-in-options-mail-noclient" }),
  other({ id: "HM-SET-01", name: "Settings, with Email accounts", route: "settings", file: "settings-mail" }),
  other({ id: "HM-SET-09", name: "What Hermit can use, with email", route: "use", file: "use-mail" }),
  other({ id: "HM-SET-02", name: "Privacy, with the email providers' hosts", route: "privacy", file: "privacy-mail" }),

  // Dev-only screens
  other({ id: "HM-DEV-01", name: "Autofill diagnostics (dev only)", route: "autofill-debug" }),
  other({ id: "HM-DEV-02", name: "Wallet worklet spike (dev only)", route: "wallet-debug" }),
  other({ id: "DEV", name: "On-phone model eval (dev only)", route: "eval" }),
];
