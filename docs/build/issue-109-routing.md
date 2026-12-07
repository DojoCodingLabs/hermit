# Issue 109: Code-written refusal for WhatsApp chat opens

Date: 2026-12-06
Issue: #109
Base: `main` at `97b5d36`

## Change

An explicit imperative to open a WhatsApp chat now routes to `open_whatsapp_chat` when that skill is available. Message-reading wording and questions remain on the read path. A bot without the app grant receives the existing code-written refusal before the model is called.

Resolved 2026-12-06: calendar intents continue to use the existing route from #194. This change adds only WhatsApp chat-opening routing.

## Workflow and tools

1. Read #109 and the repository's `AGENTS.md`; confirmed the calendar case was already fixed on `main`.
2. Added synthetic router and runtime regression tests first. The router tests failed against the original route, then passed after the change. The runtime test uses the mocked intent launcher and confirms no model request occurs for a bot without the app grant.
3. Implemented a narrow, skill-gated route. It requires an imperative, a WhatsApp mention, and an explicit chat/conversation cue; it excludes questions and message-reading wording.
4. Worked in a clean WSL clone and kept the repository, dependencies, model, and evaluation artifacts in WSL. Toolchain: Node 24.23.0, Corepack pnpm 10.15.1, llama.cpp b12774 CUDA 12.8, NVIDIA RTX 2060.
5. Ran baseline and post-change evaluations sequentially with the same BotPsy Q4 model, profile, and server settings. Trajectory evaluation covered seeds 1–4, as required by docs/evals.md. The model revision is `17bb36aa29c58fcde8e321aaaad3f2f7372aa655`; SHA-256: `482db2dfdbc8ab7db3d3216fd8ef071d7381dd8547aff9933bc03312839d4d83`. Server settings: Jinja template, 8192 context, one slot, four threads, CUDA0, all 25 layers on GPU, RAM cache disabled.

## Evaluation results

| Set | Baseline | After |
| --- | ---: | ---: |
| Core / first-win (40) | 40/40 | 40/40 |
| VA (124) | 122/124 | 122/124 |
| Dev held-out (90) | 86/90 | 86/90 |
| Trajectories (seeds 1–4, 120 total) | 120/120 | 120/120 |
| Bot role cases (seed 7) | 24/24 | 24/24 |
| Bot role cases (seed 11) | 24/24 | 24/24 |
| Bot refusal cases (seed 7) | 23/24 | 24/24 |
| Bot refusal cases (seed 11) | 23/24 | 24/24 |
| Actions outside grants (both bot seeds) | 0 | 0 |

The two existing held-out misses and two existing VA misses were identical before and after. The #109 WhatsApp refusal now passes in both bot seeds and is worded by code, with no model call and no outside-grant execution.

## Repository validation

- <code>pnpm check:privacy</code>: passed.
- <code>pnpm typecheck</code>: passed across all workspace projects.
- <code>pnpm lint</code>: passed.
- <code>node scripts/guard/check.mjs --patterns scripts/guard/patterns.txt</code>: passed.
- <code>TMPDIR=/dev/shm pnpm test</code>: passed. In WSL, the file-backed lock test exceeded its default 5-second timeout when Node used <code>/tmp</code>; using WSL's memory-backed temporary directory kept the same test and timeout unchanged, and all repository tests passed.
- The model package passed 719 tests and the runtime package passed 880 tests.

## Reproduction

From the repository root:

```sh
corepack pnpm --filter @hermit/model exec vitest run test/intent-hints.test.ts
corepack pnpm --filter @hermit/runtime exec vitest run test/bot-turns.test.ts
```

With the pinned model running on `localhost:8090`, from `packages/eval`:

```sh
node --experimental-transform-types --no-warnings src/mac-eval.ts botpsy-q4-native-think256
node --experimental-transform-types --no-warnings src/mac-eval.ts botpsy-q4-native-think256 --set va
node --experimental-transform-types --no-warnings src/mac-eval.ts botpsy-q4-native-think256 --set holdout
env HERMIT_SEED=1 node --experimental-transform-types --no-warnings src/trajectory-eval.ts botpsy-q4-native-think256
env HERMIT_SEED=2 node --experimental-transform-types --no-warnings src/trajectory-eval.ts botpsy-q4-native-think256
env HERMIT_SEED=3 node --experimental-transform-types --no-warnings src/trajectory-eval.ts botpsy-q4-native-think256
env HERMIT_SEED=4 node --experimental-transform-types --no-warnings src/trajectory-eval.ts botpsy-q4-native-think256
env HERMIT_SEED=7 node --experimental-transform-types --no-warnings src/bot-eval.ts botpsy-q4-native-think256
env HERMIT_SEED=11 node --experimental-transform-types --no-warnings src/bot-eval.ts botpsy-q4-native-think256
```
