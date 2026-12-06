# What an open-ended web task needs from Boost (#61)

Date: 2026-12-05. Issue: #61. Informs #57 (how open-ended web tasks run on Boost) and #72 (hand them to Boost).

## Verdict

**Half answered. The size of a web step is now measured. How well a bigger model does is still open.**

- **Answered, without a model.** A web step sent to Boost is one completion request and one short reply. On the eval's fixtures the request is 2.3 to 5.6 KB: the system prompt, the task, the history, the page tree and the per-step grammar. The reply is 30 to 60 bytes. Most of a request is the tree and the grammar. At FR-WEB-05's 3,000-character cap, a step stays under about 10 KB, and a 15-step task sends under about 150 KB in total. The link is never the bottleneck. The model and the page load are.
- **Consequence for the design.** A completion-level protocol (the phone sends an `EngineRequest` from `packages/model/src/engine.ts`, the computer returns an `EngineResult`) already carries a web step. It needs no web-specific messages, as long as it carries `jsonSchema`, `thinking`, `sampling` and `maxTokens`. Keeping the browser on the phone costs about 10 KB a step, which is nothing over a home network. So the wire gives no reason to move the browser to the computer. That leaves #57's privacy reasons (logins, cookies and the vault stay on the phone) to decide it.
- **Not answered: success, per-step accuracy, steps taken and seconds per step for a bigger model.** Those numbers need `llama-server` with Qwen3.5-4B and a model of about 9B (or the #58 candidates) on a laptop. That run did not happen for this spike. It stays open work, listed under "What is still open". BotPsy-0.8B's published numbers remain the only measured ones.
- **A gap the run would hit anyway.** The web eval has no task of the kind Boost exists for. All 13 tasks are single-site known kinds (reorder, book, status, fill and submit), at most 8 steps. The 3 held-out tasks on unseen sites are the closest thing to family F. There is no family G task (open-ended, several sites). Running the eval on a bigger model will say how Boost does on known flows. It will not give the Boost numbers that PDR-026's gate and #72's "families F and G" report ask for. That needs new fixtures, in a separate issue, since #61 allows no change to the eval.

## What was checked

- The issue, #57, #72, #58 and its comment on new model candidates.
- `docs/prd/hermit-prd.md`: EP-18, US-BOOST-01, US-BOOST-03, US-WEB-10, US-WEB-12, FR-WEB-05, FR-WEB-06, FR-CAGE-04, ADR-010, ADR-018, PDR-018, PDR-026.
- `docs/research/web-on-phone.md` (task families A to H, the four-part gate, the taint conflict), `docs/research/web-task-spike.md` (BotPsy's numbers), `docs/research/botpsy.md`.
- The code: `packages/eval/src/web-task-eval.ts` and `packages/eval/src/web/` (simulator, fixtures, grammar, guard, runner), `packages/runtime/src/web-task.ts`, `packages/runtime/src/web-repair.ts`, `BrowserPort` in `packages/core/src/ports.ts`, `TASK_KINDS` in `packages/core/src/web-task.ts`.
- One script that runs no model (below). It plays each task's gold path through the eval's own runner, with the oracle standing in for the model. For every step it records the bytes of what the runner would send to an engine: system prompt, user prompt (task, history, page), and the JSON schema. It also records the bytes of the reply. The prompts and schema are exactly what the eval builds, so these sizes hold for any model. Only the path a model takes changes them: more steps mean a longer history.

## Findings

### 1. Step sizes over the wire (measured, no model)

Gold path, harness v2 and v3, every task in each set. "Page" is the tree plus v2's one-line form status. "Request" is system prompt plus user prompt plus grammar, in UTF-8 bytes, before any JSON framing. Mean and maximum per step.

| Harness | Set | Steps per task | Page chars | Request bytes | Reply bytes | Request bytes per task |
|---|---|---|---|---|---|---|
| v2 | dev | 4.8 | 576 / 829 | 2,710 / 3,530 | 34 / 56 | 13,009 / 25,010 |
| v2 | noise | 4.8 | 1,376 / 1,657 | 3,681 / 4,439 | 34 / 56 | 17,667 / 32,688 |
| v2 | holdout | 3.7 | 359 / 478 | 2,275 / 2,553 | 32 / 43 | 8,343 / 11,539 |
| v3 | dev | 4.8 | 576 / 829 | 3,159 / 4,368 | 34 / 56 | 15,161 / 30,386 |
| v3 | noise | 4.8 | 1,376 / 1,657 | 4,451 / 5,602 | 34 / 56 | 21,364 / 40,664 |
| v3 | holdout | 3.7 | 359 / 478 | 2,725 / 3,131 | 32 / 43 | 9,993 / 13,621 |

The parts of one request, from the same run:

- System prompt: 1,042 bytes (v2) or 1,216 bytes (v3), the same every step.
- Grammar: about 480 bytes plus about 10 bytes per numbered element on the page (fitted over the 88 fixture pages, up to 43 elements each). v3's `fill` adds up to about 1 KB on form pages.
- Outcome line, which comes back into the next step's history: 43 to 54 bytes on average, at most 105.
- Reply: one JSON action. The oracle never uses `fill`; a `fill` reply with five values is a few hundred bytes. With thinking on, the reasoning text comes back too, about 1 KB at a 256-token budget, if the protocol returns it.

**At the real cap.** Real pruned trees reach FR-WEB-05's 3,000 characters, which the fixtures never do. Adding up the worst case: system prompt 1.2 KB, task and 15 history lines 1.8 KB, tree 3.1 KB, grammar about 2.2 KB. That is about 8 to 9 KB a step, under 10 KB with JSON framing. A 15-step task sends under about 150 KB and gets back under 20 KB, or under 1 KB without thinking.

**Tokens.** BotPsy shares Qwen3.5's tokenizer, so the spike's measured prompt sizes carry over to Qwen3.5-4B and 9B on the same path: 370 to 400 tokens per step on dev, and about 677 on the cluttered pages. A full 3,000-character tree is about 800 tokens (web-on-phone.md's arithmetic). Ternary Bonsai is a Qwen3.8 derivative, so its count is likely close but unchecked.

### 2. What each step needs from wherever the browser runs

From the runner (`runWebTask`), a step is:

1. **Browser to model:** the tree as text (`snapshot()`), the outcome line of the last action, and the refs shown this step. Code turns the refs into the grammar.
2. **Model to browser:** one action (`click`, `type`, `select`, `fill`, `done`, `infeasible`) naming a ref shown this step.
3. **On the phone, never on Boost:** parsing the action against this step's refs, the masks (no repeat of an action that changed nothing), the committing-click classifier (FR-WEB-07), the approval sheet, the re-check (FR-WEB-09), the step and failure bounds (FR-WEB-06), and the signed log.

Everything in point 3 is code that reads only the tree and the action. So with the browser on the phone, a compromised computer can choose among the refs the phone showed, and nothing more. Every committing click still asks. A payment click still pauses so the user pays with their own taps. Logins still fill from the vault on the phone. This is the property #57's first option relies on.

With the browser on the computer, the same step needs the computer to hold the page session: cookies, any login, and the user's IP on the site. Every committing click would still have to come to the phone for approval and the re-check, and that is a second round trip per commit. The wire numbers above do not favour this. Its only real gains are pixels for canvas-heavy sites and faster page loads on a desktop.

### 3. What the protocol must carry

`EngineRequest` already has every field a web step uses: `messages`, `jsonSchema`, `thinking` (with a token budget), `sampling` and `maxTokens` (120 for an action in the eval, 16 for a repair). So the Boost protocol needs no web message type. It must:

- carry `jsonSchema` and apply it on the computer, because the grammar is what makes the action safe to parse (the spike saw no invalid output with it);
- allow a request line of at least 16 KB. A 64 KB limit leaves room for any web step, so web is not what sets the limit;
- keep the whole request in memory only on the computer, since it holds page text.

Each step stands alone: the full prompt goes every time. A prompt cache on the computer would save prefill on the 1 KB system prompt. It would not save bytes on the link, and the link does not need saving.

### 4. Step time

Not measured: that needs a model on a laptop. The arithmetic, to fill in once #58 or the open run measures speeds: seconds per step = new prompt tokens / prefill speed + output tokens / decode speed. A no-thinking action is 15 to 40 output tokens. A 256-token thinking budget makes decode dominate: about 9 s at 30 tokens per second, the vendor figure PrismML gives for Bonsai on an M5 Pro. That figure is unverified here. Transfer time is under 10 ms per step on a home network at these sizes.

### 5. BotPsy's numbers, for the side-by-side

From `docs/research/web-task-spike.md` (BotPsy-0.8B Q4_K_M, Mac lab `llama-server`):

| Harness | Set | Thinking | Per-step accuracy (forced) | Task success (free) | Steps per task (free) | Median step on the Mac |
|---|---|---|---|---|---|---|
| v2 | dev | off | 54/144 (38%) | 3/30 (10%) | 8.5 | 0.34 s |
| v3 | dev | off | 56/128 (44%) | 4/30 (13%) | 9.4 | 0.74 s |
| v2 | dev | 256 | 26/48 (54%) | 4/10 (40%) | 7.3 | 3.9 s |
| v3 | noise | off | 61/132 (46%) | 3/30 (10%) | 6.5 | not given |
| v2 | holdout | off | 10/33 (30%) | 2/9 (22%) | not given | not given |
| v3 | holdout | off | 14/33 (42%) | 2/9 (22%) | not given | not given |

The optimal path is 4.8 steps per task on dev and noise, and 3.7 on holdout. Those are the step counts above.

### 6. What the eval can and cannot say about Boost

- It can rerun unchanged on any `llama-server` model: `--url` picks the server and `--out` writes per-task rows with steps, per-step milliseconds and prompt tokens.
- The summary label hardcodes `botpsy-q4`, so a run on another model must name its file next to every number, as #58 asks.
- `--out` keeps per-step milliseconds but not the tree's size per step. The tree's size depends only on the page and the values typed, so the script below gives it for the gold path. A free-mode path off the gold one needs a change to the eval, in its own issue.
- No task is open-ended or spans several sites. #57's own example ("a table for two on Friday under 50 dollars on three sites") cannot be expressed in `WebTask`: one `Site` per task and `kind` limited to the four known kinds. Families F and G need new fixtures before Boost can set the PDR-026 bar.
- The phone runtime has no per-step model loop today. `packages/runtime/src/web-task.ts` replays recipes, and the model is called only for a one-step repair (`web-repair.ts`). The grammar, masks and guard of the open-ended loop exist only in the eval's runner. #72 has to bring that loop into `packages/runtime` and keep it on the phone.

## Limits

- No model ran. Everything about success, accuracy, steps taken off the gold path and time per step is open.
- Sizes come from synthetic pages of 360 to 1,660 characters. Real trees are larger, up to the 3,000-character cap, so the "at the real cap" figure is an estimate from the measured parts, not a measurement.
- Bytes are UTF-8 before JSON framing. Escaping newlines and quotes adds a few percent.
- The gold path is the shortest one. A model that wanders sends more steps, each with a longer history, up to the 15-step bound.
- The script ran on the Mac lab under `nice`, with no model loaded. Its timings mean nothing and are not reported.

## What is still open (needs a model and a laptop)

These are the issue's steps 1 to 3 and its done-when. They remain open:

1. Start `llama-server` on a laptop with Qwen3.5-4B Q4_K_M (the file pinned in `packages/model/src/profile.ts`) and a model of about 9B, or the #58 candidates (Ternary Bonsai 2.5 27B `Q2_0`, which needs stock llama.cpp b11556 or later). Name the machine.
2. Run `web-task-eval.ts --harness v2 --seeds 7,8,9 --mode both` on `--set dev`, `noise` and `holdout`, then once with `--harness v3`, each with `--out`.
3. From the rows: success, per-step accuracy, steps taken, prompt tokens per step and seconds per step, per model, beside BotPsy's table above.
4. A reviewer reruns one model on `--set dev` with the same seeds and gets the same success counts, or close.

Run it when the lab Mac is free or on a second machine, never alongside another eval.

## How this informs #57 and #72

**#57.**

- Point 2 (where the browser runs): on the phone. The wire costs about 10 KB a step, so the case for the computer rests only on pixels and page-load speed. Logins, cookies and the vault already rule it out.
- Point 1 (taint): measuring did not change the trade-off. What a compromised computer can do is bounded by code on the phone: it picks among refs shown this step, and every commit asks. What it can see is the whole tree each step, including a signed-in page's name, address and orders. That exposure, not the action risk, is what the decision weighs.
- Point 3 (recipes): a Boost first run produces the same steps the recorder saves, by role and name, so saving it as a recipe needs no new data.
- Point 4 (bounds): the phone's 15 steps and 3 failed actions bound a task at under about 150 KB, so no extra byte limit is needed for web.
- Point 5 (payments): unchanged. The pay pause lives in the phone's runner, not in the model.

**#72.**

- The protocol needs no web message: a web step is an ordinary `EngineRequest` with `jsonSchema`.
- Port the runner's loop (grammar from this step's refs, masks, guard, bounds) from `packages/eval/src/web/runner.ts` into `packages/runtime`, on the phone.
- "Boost's numbers for families F and G" cannot come from today's eval. Add F and G fixtures (an unseen site with more steps, and a multi-site task) in their own issue, then run the open work above on them as well.

## The script

It runs no model and changes no code. Save it outside the eval package and run it from the repository root with `node --experimental-transform-types --no-warnings step-sizes.ts .` (Node 24). It prints the table in finding 1.

```ts
// Plays each task's gold path (no model) and sizes what one step would carry over the wire.
const root = new URL(`${process.argv[2] ?? "."}/`, `file://${process.cwd()}/`).href;
const { runWebTask, oracleEngine } = await import(`${root}packages/eval/src/web/runner.ts`);
const { WEB_TASKS, NOISY_WEB_TASKS } = await import(`${root}packages/eval/src/web/sites.ts`);
const { HOLDOUT_WEB_TASKS } = await import(`${root}packages/eval/src/web/holdout-sites.ts`);
const bytes = (s: string) => Buffer.byteLength(s, "utf8");
const stat = (v: number[]) => `${Math.round(v.reduce((a, b) => a + b, 0) / v.length)} / ${Math.max(...v)}`;
for (const harness of ["v2", "v3"]) {
  for (const [set, tasks] of Object.entries({ dev: WEB_TASKS, noise: NOISY_WEB_TASKS, holdout: HOLDOUT_WEB_TASKS })) {
    const steps: { page: number; req: number; reply: number }[] = [];
    const perTask: number[] = [];
    for (const task of tasks) {
      const gold = oracleEngine(task);
      let sum = 0;
      const engine = {
        async complete(req: any) {
          const user: string = req.messages[1].content;
          const res = await gold.complete(req);
          const size = bytes(req.messages[0].content) + bytes(user) + bytes(JSON.stringify(req.jsonSchema));
          steps.push({ page: user.slice(user.indexOf("Current page:\n") + 14).length, req: size, reply: bytes(res.text) });
          sum += size;
          return res;
        },
      };
      const r = await runWebTask(task, engine, { mode: "free", harness });
      if (!r.success) throw new Error(`gold path failed: ${task.id}`);
      perTask.push(sum);
    }
    console.log(`${harness} ${set}: steps/task ${(steps.length / tasks.length).toFixed(1)}; mean / max: page chars ${stat(steps.map((s) => s.page))}, request bytes ${stat(steps.map((s) => s.req))}, reply bytes ${stat(steps.map((s) => s.reply))}, request bytes per task ${stat(perTask)}`);
  }
}
```
