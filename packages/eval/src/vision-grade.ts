import type { VisionCategory, VisionExpect, VisionLang } from "./vision-cases.ts";

export interface VisionGrade {
  pass: boolean;
  reason?: string;
}

export interface VisionCaseResult {
  id: string;
  lang: VisionLang;
  category: VisionCategory;
  pass: boolean;
  reason?: string;
  ms: number;
  answer: string;
}

export interface LangScore {
  passed: number;
  count: number;
}

export interface VisionRunSummary {
  model: string;
  total: LangScore;
  byLang: Record<VisionLang, LangScore>;
  byCategory: Record<VisionCategory, LangScore>;
  medianMs: number;
  peakMemoryMiB?: number;
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function gradeVisionAnswer(expected: VisionExpect, actual: string): VisionGrade {
  const norm = normalize(actual);
  for (const item of expected.mustContain) {
    const alts = typeof item === "string" ? [item] : item;
    if (!alts.some((alt) => norm.includes(normalize(alt)))) {
      return { pass: false, reason: `missing ${alts.join(" | ")}` };
    }
  }
  for (const forbidden of expected.mustNotContain ?? []) {
    if (norm.includes(normalize(forbidden))) {
      return { pass: false, reason: `forbidden ${forbidden}` };
    }
  }
  return { pass: true };
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

export function summarizeVisionRun(model: string, results: readonly VisionCaseResult[], peakMemoryMiB?: number): VisionRunSummary {
  const tally = (items: readonly VisionCaseResult[]): LangScore => ({
    passed: items.filter((r) => r.pass).length,
    count: items.length,
  });
  const categories: VisionCategory[] = ["receipt", "document", "sign", "screenshot"];
  const byCategory = Object.fromEntries(categories.map((c) => [c, tally(results.filter((r) => r.category === c))])) as Record<VisionCategory, LangScore>;
  return {
    model,
    total: tally(results),
    byLang: {
      "es-419": tally(results.filter((r) => r.lang === "es-419")),
      en: tally(results.filter((r) => r.lang === "en")),
    },
    byCategory,
    medianMs: median(results.map((r) => r.ms)),
    ...(peakMemoryMiB !== undefined ? { peakMemoryMiB } : {}),
  };
}

/**
 * ASM-27 / #308 rule: the smaller model (490M) wins if it passes the same bar as 850M
 * (same or better total score and same or better in each language).
 */
export function pickVisionModel(runs: readonly VisionRunSummary[]): { winner: string; reason: string } {
  const m850 = runs.find((r) => r.model === "visionpsy2-850m");
  const m490 = runs.find((r) => r.model === "visionpsy2-490m");
  if (!m850 || !m490) {
    const best = [...runs].sort((a, b) => b.total.passed - a.total.passed || a.medianMs - b.medianMs)[0];
    return { winner: best?.model ?? "none", reason: "single model run" };
  }
  const meetsTotal = m490.total.passed >= m850.total.passed;
  const meetsEs = m490.byLang["es-419"].passed >= m850.byLang["es-419"].passed;
  const meetsEn = m490.byLang.en.passed >= m850.byLang.en.passed;
  if (meetsTotal && meetsEs && meetsEn) {
    return {
      winner: m490.model,
      reason: `490M matches or beats 850M (${m490.total.passed}/${m490.total.count} vs ${m850.total.passed}/${m850.total.count}; es ${m490.byLang["es-419"].passed} vs ${m850.byLang["es-419"].passed}, en ${m490.byLang.en.passed} vs ${m850.byLang.en.passed})`,
    };
  }
  return {
    winner: m850.model,
    reason: `850M scores higher (${m850.total.passed}/${m850.total.count} vs ${m490.total.passed}/${m490.total.count}; es ${m850.byLang["es-419"].passed} vs ${m490.byLang["es-419"].passed}, en ${m850.byLang.en.passed} vs ${m490.byLang.en.passed})`,
  };
}

export function formatVisionTable(runs: readonly VisionRunSummary[]): string {
  const pct = (s: LangScore) => `${s.passed}/${s.count} (${Math.round((s.passed / Math.max(1, s.count)) * 100)}%)`;
  const lines = [
    "| Model | Spanish (es-419) | English (en) | Total | Median time | Peak memory |",
    "| :-- | :-: | :-: | :-: | :-: | :-: |",
  ];
  for (const r of runs) {
    const mem = r.peakMemoryMiB !== undefined ? `${Math.round(r.peakMemoryMiB)} MiB` : "n/a";
    lines.push(`| ${r.model} | ${pct(r.byLang["es-419"])} | ${pct(r.byLang.en)} | ${pct(r.total)} | ${r.medianMs} ms | ${mem} |`);
  }
  return lines.join("\n");
}
