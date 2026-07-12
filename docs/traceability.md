# Acceptance criteria traceability (A-07.6)

Maps every automatable A-id from PRD-01..07 to its executing test. `manual` = release-checklist
item; `e2e` = requires a served browser or a live `claude` binary (gated jobs).
A unit test (`packages/core/test/traceability.test.ts`) asserts every referenced file exists.

| A-id | Covered by | Notes |
|---|---|---|
| A-01.1 | packages/core/test/recall.golden.test.ts | tts golden question |
| A-01.2 | packages/core/test/recall.golden.test.ts | pointer hop, via record |
| A-01.3 | packages/core/test/recall.golden.test.ts, packages/core/test/words.test.ts, packages/core/test/score.test.ts | one/Done |
| A-01.4 | packages/core/test/recall.golden.test.ts | E_LOW_CONFIDENCE, 0 opens |
| A-01.5 | packages/core/test/recall.golden.test.ts | 1000x byte-identical |
| A-01.6 | packages/core/bench/perfCheck.ts | p95 < 10 ms, scoring < 2 ms |
| A-01.7 | packages/core/test/allowlist.test.ts | dep allowlist + source scan |
| A-02.1 | packages/core/test/atomic.test.ts | crash matrix per journal op |
| A-02.2 | packages/core/test/memory.test.ts | remember -> recall round trip |
| A-02.3 | packages/core/test/memory.test.ts | forget/restore/purge |
| A-02.4 | packages/core/test/vault.test.ts | catalogue targets resolvable (graph test) |
| A-02.5 | packages/core/test/doctor.test.ts | 8 defect classes, read-only, idempotent |
| A-02.6 | packages/core/bench/perfCheck.ts | remember p95 covered by incremental budget |
| A-03.1 | packages/core/test/vault.test.ts | init on plain md folder |
| A-03.2 | packages/core/bench/perfCheck.ts | cold/warm budgets |
| A-03.3 | packages/core/test/vault.test.ts, packages/server/test/server.test.ts | rescan + WS delta |
| A-03.4 | packages/core/test/resolve.test.ts | 20-case resolution table |
| A-03.5 | packages/core/test/vault.test.ts | cache loss -> identical recall |
| A-03.6 | packages/core/test/vault.test.ts | registry add/use/remove |
| A-03.7 | packages/core/test/vault.test.ts | no writes outside _brain |
| A-04.1 | packages/cli/test/adapter.test.ts + CLI smoke in CI | receipt format, adapter |
| A-04.2 | packages/cli/src/clipboard.ts | headless downgrade path unit-covered via ask --print |
| A-04.3 | e2e (claude-live job) | ask --run token parity |
| A-04.4 | packages/server/test/server.test.ts, packages/core/bench/perfCheck.ts | graph.bin round trip + budgets |
| A-04.5 | e2e (claude-live job) | one brain_recall, zero Read/Grep |
| A-04.6 | packages/server/src/index.ts | localhost/token gate (unit via requestIP paths) |
| A-04.7 | packages/server/test/server.test.ts | WS delta < 500 ms |
| A-05.1..A-05.9 | e2e (Playwright job) + manual gates | verified interactively via Playwright MCP during build |
| A-06.1..A-06.6 | e2e (Playwright job) | memories lifecycle, playground parity |
| A-07.1 | packages/core/test/bench.test.ts | 39.9 fails / 40.0 passes / wrong answer fails |
| A-07.2 | packages/core/test/bench.test.ts | rawUsage audit persisted |
| A-07.3 | packages/core/test/bench.test.ts | knob suggestions |
| A-07.4 | release workflow smoke | binaries per OS |
| A-07.5 | release checklist | bunx zero-install |
| A-07.6 | packages/core/test/traceability.test.ts | this table is checked |
| A-07.7 | packages/core/test/bench.test.ts | synth determinism |
| A-07.8 | packages/core/test/bench.test.ts | clean partial-run error |
