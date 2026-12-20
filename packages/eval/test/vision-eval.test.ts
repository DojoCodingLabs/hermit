import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { VISION_CASES, VISION_DIR, VISION_MODELS, VISION_SET, type VisionCategory } from "../src/vision-cases.ts";
import { formatVisionTable, gradeVisionAnswer, pickVisionModel, summarizeVisionRun, type VisionCaseResult } from "../src/vision-grade.ts";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("the VisionPsy2 spike eval (#308, ASM-27)", () => {
  test("a development set, never a blind one (docs/evals.md)", () => {
    expect(VISION_SET).toBe("development");
  });

  test("pins VisionPsy2-850M and VisionPsy2-490M (Q4_K_M + mmproj) by Hugging Face revision and SHA-256", () => {
    expect(Object.keys(VISION_MODELS).sort()).toEqual(["visionpsy2-490m", "visionpsy2-850m"]);
    for (const m of Object.values(VISION_MODELS)) {
      expect(m.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(m.license).toBe("Apache-2.0");
      for (const f of [m.model, m.mmproj]) {
        expect(f.url.startsWith("https://huggingface.co/qvac/")).toBe(true);
        expect(f.url).toContain(`/resolve/${m.revision}/`);
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(f.size).toBeGreaterThan(1_000_000);
      }
    }
    expect(VISION_MODELS["visionpsy2-490m"].model.size).toBeLessThan(VISION_MODELS["visionpsy2-850m"].model.size);
  });

  test("30 cases, half Spanish and half English, covering receipts, documents, signs and screenshots", () => {
    expect(VISION_CASES).toHaveLength(30);
    expect(VISION_CASES.filter((c) => c.lang === "es-419")).toHaveLength(15);
    expect(VISION_CASES.filter((c) => c.lang === "en")).toHaveLength(15);
    expect(new Set(VISION_CASES.map((c) => c.id)).size).toBe(30);

    const categories: VisionCategory[] = ["receipt", "document", "sign", "screenshot"];
    for (const cat of categories) {
      const ofCat = VISION_CASES.filter((c) => c.category === cat);
      expect(ofCat.length, cat).toBeGreaterThanOrEqual(6);
      expect(ofCat.filter((c) => c.lang === "es-419").length, `${cat} es`).toBe(ofCat.filter((c) => c.lang === "en").length);
    }
  });

  test("every case points to a real PNG fixture in packages/eval/cases/vision", () => {
    for (const c of VISION_CASES) {
      const full = resolve(VISION_DIR, c.image);
      expect(existsSync(full), `${c.id}: missing ${c.image}`).toBe(true);
      const header = readFileSync(full).subarray(0, 8);
      expect(header.equals(PNG_MAGIC), `${c.id}: not a valid PNG`).toBe(true);
    }
  });

  test("made-up data only (no real phone numbers or non-.example domains)", () => {
    const raw = JSON.stringify(VISION_CASES);
    for (const url of raw.match(/https?:\/\/[^\s"\\]+/g) ?? []) {
      expect(new URL(url).hostname, url).toMatch(/\.example$/);
    }
    for (const email of raw.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? []) {
      expect(email.toLowerCase(), email).toMatch(/\.example$/);
    }
    expect(raw).not.toMatch(/\+506|\b[678]\d{7}\b/);
  });
});

describe("vision answer grading and reporting", () => {
  test("gradeVisionAnswer is case-insensitive, accent-insensitive, and supports alternatives", () => {
    const expectSpec = { mustContain: [["18.50", "18,50"], "sabado"] };
    expect(gradeVisionAnswer(expectSpec, "El total es $18,50 y cierra el Sábado.").pass).toBe(true);
    expect(gradeVisionAnswer(expectSpec, "Total: 18.50 on sabado").pass).toBe(true);
    expect(gradeVisionAnswer(expectSpec, "El total es $18,50 y cierra el domingo.").pass).toBe(false);
  });

  test("gradeVisionAnswer enforces mustNotContain distractors", () => {
    const expectSpec = { mustContain: [["42.50", "42,50"]], mustNotContain: ["37.00", "37,00"] };
    expect(gradeVisionAnswer(expectSpec, "The total is $42.50.").pass).toBe(true);
    expect(gradeVisionAnswer(expectSpec, "Subtotal is $37.00 and total is $42.50.").pass).toBe(false);
  });

  test("summarizeVisionRun, pickVisionModel, and formatVisionTable pick the smaller model when it ties or beats 850M", () => {
    const mk = (id: string, lang: "es-419" | "en", pass: boolean, ms: number): VisionCaseResult => ({
      id, lang, category: "receipt", pass, ms, answer: pass ? "ok" : "wrong",
    });
    const r850 = summarizeVisionRun("visionpsy2-850m", [
      mk("es-1", "es-419", true, 900), mk("es-2", "es-419", false, 1100),
      mk("en-1", "en", true, 800), mk("en-2", "en", true, 1000),
    ], 1180);
    const r490Tie = summarizeVisionRun("visionpsy2-490m", [
      mk("es-1", "es-419", true, 500), mk("es-2", "es-419", false, 700),
      mk("en-1", "en", true, 600), mk("en-2", "en", true, 800),
    ], 840);
    const r490Worse = summarizeVisionRun("visionpsy2-490m", [
      mk("es-1", "es-419", false, 500), mk("es-2", "es-419", false, 700),
      mk("en-1", "en", true, 600), mk("en-2", "en", true, 800),
    ], 840);

    expect(r850.total).toEqual({ passed: 3, count: 4 });
    expect(r850.byLang["es-419"]).toEqual({ passed: 1, count: 2 });
    expect(r850.byLang.en).toEqual({ passed: 2, count: 2 });
    expect(r850.medianMs).toBe(950);
    expect(r850.peakMemoryMiB).toBe(1180);

    expect(pickVisionModel([r850, r490Tie]).winner).toBe("visionpsy2-490m");
    expect(pickVisionModel([r850, r490Worse]).winner).toBe("visionpsy2-850m");

    const table = formatVisionTable([r850, r490Tie]);
    expect(table).toContain("| Model |");
    expect(table).toContain("visionpsy2-850m");
    expect(table).toContain("visionpsy2-490m");
    expect(table).toContain("1180 MiB");
  });
});
