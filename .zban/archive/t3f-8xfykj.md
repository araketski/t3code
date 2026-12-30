---
title: Open the upstream sync PR automatically when a new nightly appears
status: done
type: feature
discovered_from: t3f-3rjqv6
created_at: 2026-12-29T20:33:59Z
closed_at: 2026-12-30T00:03:16Z
---

Goal: the fork follows upstream nightlies without anyone checking by hand.

- [x] Spot a new nightly: compare `gh release list --repo pingdotgg/t3code` with the newest nightly contained in main (scripts/fork/build-release already does this check)
- [x] Create `sync/upstream-YYYYMMDD`, merge upstream/main, run `dev checks` and open the pull request on araketski/t3code (ADR-2)
- [x] Stop and report on merge conflicts
- [x] Decide what runs it, for example a T3 Code scheduled task

## Summary of Changes

`dev sync-upstream` (`scripts/fork/sync-upstream`, PR #8) finds upstream's newest nightly, merges its commit in a separate worktree, runs `dev checks` and opens the pull request on `araketski/t3code`. It opens nothing when the merge conflicts or a check fails, and keeps the worktree. Nobody merges or releases automatically.

An hourly T3 Code workflow on `t3gion`, `~/.t3/workflows/upstream-sync.ts`, runs it with one check at a time. It starts one agent, which only looks and reports, when a merge or a check stopped the sync. GitHub failures pause the run, which tries again by itself. ADR-2 records the decision.

Checks: `dev checks` on the merged head; independent reviews with no open findings; two real syncs on `t3gion` (391 s and 474 s, lowest free memory 2.3 GB); conflict, failed check, failed push, restart and simultaneous runs with stand-ins; the installed workflow's first run on `t3gion` ended as "up to date".
