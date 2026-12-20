// VisionPsy2 spike eval (#308, ASM-27): 30 made-up images (15 Spanish, 15 English) against llama-server --jinja.
// Usage: node --no-warnings src/vision-eval.ts --model visionpsy2-850m [--url http://localhost:8090] [--peak-mib N] [--out file.jsonl]
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { VISION_CASES, VISION_DIR, VISION_MODELS } from "./vision-cases.ts";
import { formatVisionTable, gradeVisionAnswer, summarizeVisionRun, type VisionCaseResult } from "./vision-grade.ts";
import { llamaServerVision } from "./llama-engine.ts";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const model = flag("--model") ?? "visionpsy2-850m";
const url = flag("--url") ?? "http://localhost:8090";
const out = flag("--out");
const only = flag("--only");
const peakRaw = flag("--peak-mib");
const peakMiB = peakRaw !== undefined ? Number(peakRaw) : undefined;
const cases = only ? VISION_CASES.filter((c) => c.id === only || c.lang === only || c.category === only) : VISION_CASES;

const spec = VISION_MODELS[model as keyof typeof VISION_MODELS];
if (spec) {
  console.log(`model=${spec.id} repo=${spec.repo} rev=${spec.revision.slice(0, 12)} gguf_sha256=${spec.model.sha256.slice(0, 12)} mmproj_sha256=${spec.mmproj.sha256.slice(0, 12)}`);
} else {
  console.log(`model=${model} url=${url}`);
}

const results: VisionCaseResult[] = [];
const rows: unknown[] = [];

for (const c of cases) {
  const imageBase64 = readFileSync(resolve(VISION_DIR, c.image)).toString("base64");
  const reply = await llamaServerVision(url, imageBase64, "image/png", c.question);
  const grade = gradeVisionAnswer(c.expect, reply.text);
  const res: VisionCaseResult = {
    id: c.id,
    lang: c.lang,
    category: c.category,
    pass: grade.pass,
    ...(grade.reason ? { reason: grade.reason } : {}),
    ms: reply.ms,
    answer: reply.text,
  };
  results.push(res);
  rows.push({ ...res, question: c.question, expect: c.expect, promptTokens: reply.promptTokens, predictedTokens: reply.predictedTokens, reasoning: reply.reasoning });
  console.log(`${res.pass ? "pass" : "FAIL"}  ${c.id.padEnd(14)} ${String(res.ms).padStart(5)} ms  ${res.pass ? "" : `${res.reason} | `}got=${JSON.stringify(res.answer.slice(0, 120))}`);
}

const summary = summarizeVisionRun(model, results, peakMiB);
console.log("\n" + formatVisionTable([summary]));
const cats = Object.entries(summary.byCategory).map(([k, v]) => `${k} ${v.passed}/${v.count}`).join(" | ");
console.log(`categories: ${cats}`);
if (out) writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
