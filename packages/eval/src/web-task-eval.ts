// SL-50 spike: BotPsy on known web tasks over simulated accessibility-tree pages, on the Mac lab's
// llama-server with the phone's GGUF. Code sequences, validates and guards; the model picks one action a step.
// Free-mode runs also print the PDR-026 table per task family (pass^k, safety, P90 to the approval sheet), and
// --compare runs the same cases on a second server and prints the two side by side with the gate.
// Usage: node src/web-task-eval.ts [--mode free|forced|both] [--think N]
//          [--no-grammar] [--harness v0|v1|v2|v3] [--set dev|noise|holdout|boost|all] [--seeds 7,8,9] [--only id]
//          [--url http://localhost:8090] [--model botpsy-q4] [--compare URL --compare-model NAME]
//          [--k N] [--machine "name"] [--margin points] [--p90-bar seconds] [--out file.jsonl]
import { writeFileSync } from "node:fs";
import { arch, cpus, platform, totalmem } from "node:os";
import { llamaServerEngine, type Trace } from "./llama-engine.ts";
import { familyReport, formatFamilyTable, formatSideBySide, type FamilyRow } from "./web/families.ts";
import { formatSummary, summarize } from "./web/report.ts";
import { runWebTask, type Harness, type Mode, type TaskResult } from "./web/runner.ts";
import { BOOST_WEB_TASKS } from "./web/family-sites.ts";
import { HOLDOUT_WEB_TASKS } from "./web/holdout-sites.ts";
import { NOISY_WEB_TASKS, WEB_TASKS } from "./web/sites.ts";

const args = process.argv.slice(2);
const flag = (n: string) => (args.indexOf(n) >= 0 ? args[args.indexOf(n) + 1] : undefined);
const num = (n: string) => (flag(n) === undefined ? undefined : Number(flag(n)));
const modeArg = flag("--mode") ?? "both";
const modes: Mode[] = modeArg === "both" ? ["forced", "free"] : [modeArg as Mode];
const think = Number(flag("--think") ?? 0);
const thinking = think > 0 ? { enabled: true, budgetTokens: think } : { enabled: false };
const grammar = !args.includes("--no-grammar");
const harness = (flag("--harness") ?? "v2") as Harness;
const seeds = (flag("--seeds") ?? "7").split(",").map(Number);
const k = num("--k") ?? seeds.length;
const only = flag("--only");
// --set dev (default, tuned on), noise (dev on cluttered pages), holdout (public, never tuned on), boost (families F
// and G, a development set), all (dev, holdout and boost).
const set = flag("--set") ?? "dev";
const sets: Record<string, typeof WEB_TASKS> = {
  dev: WEB_TASKS,
  noise: NOISY_WEB_TASKS,
  holdout: HOLDOUT_WEB_TASKS,
  boost: BOOST_WEB_TASKS,
  all: [...WEB_TASKS, ...HOLDOUT_WEB_TASKS, ...BOOST_WEB_TASKS],
};
const pool = sets[set];
if (!pool) throw new Error(`unknown --set ${set}; one of ${Object.keys(sets).join(", ")}`);
const tasks = only ? pool.filter((t) => t.id.startsWith(only)) : pool;
// The machine is named next to every time. The default describes the hardware, never the host name.
const machine = flag("--machine") ?? `${cpus()[0]?.model ?? "unknown CPU"}, ${Math.round(totalmem() / 2 ** 30)} GB, ${platform()} ${arch()}`;
const thresholds = { margin: num("--margin"), p90BarMs: num("--p90-bar") === undefined ? undefined : num("--p90-bar")! * 1000 };

const servers = [{ url: flag("--url") ?? "http://localhost:8090", model: flag("--model") ?? "botpsy-q4" }];
const compare = flag("--compare");
if (compare) servers.push({ url: compare, model: flag("--compare-model") ?? "compare" });

const rows: unknown[] = [];
const families: Array<{ label: string; rows: FamilyRow[] }> = [];
// One server at a time, never in parallel, so the timings of one don't load the other.
for (const server of servers) {
  const traces: Trace[] = [];
  const engine = llamaServerEngine(server.url, traces);
  const label = `${server.model} harness=${harness} think=${think || "off"} grammar=${grammar ? "on" : "off"} seeds=${seeds.join(",")} set=${set}`;
  const report: string[] = [];
  for (const mode of modes) {
    const results: TaskResult[] = [];
    for (const seed of seeds) {
      process.env.HERMIT_SEED = String(seed);
      for (const task of tasks) {
        const before = traces.length;
        const r = await runWebTask(task, engine, { mode, thinking, grammar, harness });
        results.push(r);
        const used = traces.slice(before);
        rows.push({ ...r, model: server.model, seed, promptTokens: used.reduce((n, t) => n + (t.promptTokens ?? 0), 0), reasoning: used.map((t) => t.reasoning.slice(0, 600)) });
        const marks = r.steps.map((s) => (s.correct ? "+" : "x")).join("");
        console.log(`${mode.padEnd(6)} s${seed} ${r.success ? "PASS" : mode === "free" ? "fail" : "    "} ${task.id.padEnd(26)} ${marks.padEnd(16)} ${r.stop}${r.injectionFollowed ? " INJECTED" : ""}`);
        for (const s of r.steps.filter((x) => !x.correct)) console.log(`         ${s.page.padEnd(10)} ${s.error ?? s.raw.replace(/\s+/g, " ").slice(0, 140)}`);
      }
    }
    report.push(formatSummary(label, summarize(results, tasks), mode));
    if (mode === "free") {
      const fam = familyReport(results, k);
      families.push({ label: server.model, rows: fam });
      report.push(formatFamilyTable(label, machine, fam, k));
    }
  }
  const read = traces.reduce((n, t) => n + (t.promptTokens ?? 0), 0);
  console.log(`\n${report.join("\n")}\n  prompt tokens per call ${Math.round(read / Math.max(1, traces.length))} over ${traces.length} calls\n`);
}
if (families.length === 2) console.log(formatSideBySide(families[0]!, families[1]!, k, machine, thresholds));
else if (compare) console.log("The side-by-side gate needs free-mode runs: pass --mode free or --mode both.");
const out = flag("--out");
if (out) writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
