import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { BotNews } from "../../../packages/night/src/bot-news.ts";
import type { BotReportView } from "../../../packages/runtime/src/report.ts";
import { createTranslator } from "../../../packages/copy/src/index.ts";
import { newsLineText, newsSection, offerLines, reportLines } from "./report-view.ts";

// #100 (spec 6.8): Hermit's report and the briefing's bot sections, in code's words; the bots' words only quoted.
// Synthetic names only.
const locale = (name: string) => JSON.parse(readFileSync(new URL(`../../../packages/copy/locales/${name}.json`, import.meta.url), "utf8")) as Record<string, string>;
const es = createTranslator(locale("es-419"));
const en = createTranslator(locale("en"));
const AT = new Date(2026, 10, 11, 18, 0).getTime();
const NOW = AT + 60 * 60_000;
const plain = (x: string) => x.replace(/ /g, " ");
const news = (over: Partial<BotNews> = {}): BotNews => ({ botId: "b1", name: "Viajes", at: AT, results: 0, pending: 0, money: false, login: false, failed: [], ...over });

test("HM-CHAT-01: the report's sections, newest first, one line for the quiet bots, the summary quoted and marked", () => {
  const report: BotReportView = {
    news: [news({ results: 2, pending: 1, failed: [AT], quote: "Bajó el vuelo." }), news({ botId: "b2", name: "Recetas", money: true, checkIn: "idle" })],
    quiet: ["Entrenador", "Jardín"],
    summary: { answer: "Viajes vio que bajó el vuelo.", quotes: [] },
  };
  const v = reportLines(report, es, NOW, "es-419");
  assert.equal(v.title, "Lo nuevo de tus bots");
  assert.deepEqual(v.sections.map((x) => ({ ...x, head: plain(x.head), lines: x.lines.map(plain) })), [
    { botId: "b1", head: "Viajes, 6:00 p.m.", open: "Abrir el chat de Viajes", lines: ["2 resultados nuevos", "1 cosa espera tu OK", "Viajes no pudo terminar a las 6:00 p.m."] },
    {
      botId: "b2", head: "Recetas, 6:00 p.m.", open: "Abrir el chat de Recetas",
      lines: ["Recetas quiere pagar: ábrelo para hacerlo.", "Hace 7 días que no abres Recetas. ¿Mantengo sus rutinas?"],
      checkIn: { keep: "Mantenerlas", pause: "Pausar" },
    },
  ]);
  // The bot's own words are not in the report: only the reader's summary, quoted, with code's mark.
  assert.ok(!JSON.stringify(v).includes("Bajó el vuelo."));
  assert.equal(v.quiet, "Sin novedades de Entrenador, Jardín.");
  assert.deepEqual(v.summary, { text: "“Viajes vio que bajó el vuelo.”", marked: "Hermit lo resumió de lo que escribieron tus bots. No actúa sobre esto." });
});

test("HM-CHAT-01: in English, and with no quiet bots or summary", () => {
  const v = reportLines({ news: [news({ results: 1, pending: 3 })], quiet: [] }, en, NOW, "en");
  assert.equal(v.title, "What's new with your bots");
  assert.deepEqual(v.sections[0]!.lines, ["1 new result", "3 things wait for your OK"]);
  assert.equal(v.quiet, undefined);
  assert.equal(v.summary, undefined);
});

test("HM-CHAT-01: a paused check-in says so, with nothing to answer", () => {
  const v = reportLines({ news: [news({ checkIn: "paused" })], quiet: [] }, es, NOW, "es-419");
  assert.deepEqual(v.sections[0]!.lines, ["Pausé las rutinas de Viajes. Puedes activarlas de nuevo en sus ajustes."]);
  assert.equal(v.sections[0]!.checkIn, undefined);
});

test("a news line with a time words it in the locale", () => {
  assert.equal(plain(newsLineText({ key: "HM-CHAT-01.report.failed", vars: { name: "Viajes" }, at: AT }, en, "en")), "Viajes couldn't finish at 6:00 PM.");
});

test("HM-CHAT-01: the offer of a bot, in code's words", () => {
  assert.deepEqual(offerLines(es), { text: "Me pides esto seguido. ¿Te armo un bot para eso?", yes: "Sí, ármalo", no: "No, gracias" });
  assert.deepEqual(offerLines(en), { text: "You ask me this often. Should I set up a bot for it?", yes: "Yes, set it up", no: "No, thanks" });
});

test("HM-NIGHT-02: a bot's section links its chat in the briefing's words", () => {
  assert.equal(newsSection(news({ results: 1 }), en, NOW, "en", "HM-NIGHT-02.botOpen").open, "Open Viajes's chat");
});
