---
title: "set-up-project-commands: Increment setup for the fork (dev.toml, FORK.md, zban, Mara)"
status: done
type: task
created_at: 2026-12-29T20:06:03Z
closed_at: 2026-12-29T20:08:48Z
---

Goal: run the fork with the Increment workflow while upstream files stay untouched apart from one AGENTS.md line (GOAL-1, ADR-1). Declare dev.toml, FORK.md, .zban/, .mara/ and docs/fork/ decisions; verify each dev command.

## Summary of Changes

Added dev.toml, FORK.md, .zban/ (prefix t3f), .mara/ (lean) with GOAL-1 and ADR-1..ADR-4 in docs/fork/decisions.mara.md, and a 3-line FORK.md pointer at the end of AGENTS.md. t3.json, CLAUDE.md and upstream skills unchanged (ADR-1).

Proof:

- dev doctor: valid, all [doctor] programs present.
- dev setup (vp i): exit 0, 71 s.
- dev check --variant assumptions: zban check no problems, mara project validate 0 errors, under 1 s.
- dev checks: check:changed all pass (format, check, i18n, astro, 1 test file), exit 0, 30 s.
- dev test -- packages/contracts/src/baseSchemas.test.ts: 5 tests, same as vp test run on that file.
- dev build: not run; tracked in t3f-3rjqv6.

Tried and ruled out: first dev check failed on format because Mara writes unaligned tables; fixed with vp fmt and noted in FORK.md. Reducing t3.json to dev setup skipped deliberately (ADR-1).
Mara IDs: GOAL-1, ADR-1, ADR-2, ADR-3, ADR-4.
