---
title: Open the upstream sync PR automatically when a new nightly appears
status: in-progress
type: feature
discovered_from: t3f-3rjqv6
created_at: 2026-12-29T20:33:59Z
---

Goal: the fork follows upstream nightlies without anyone checking by hand.

- [ ] Spot a new nightly: compare `gh release list --repo pingdotgg/t3code` with the newest nightly contained in main (scripts/fork/build-release already does this check)
- [ ] Create `sync/upstream-YYYYMMDD`, merge upstream/main, run `dev checks` and open the pull request on araketski/t3code (ADR-2)
- [ ] Stop and report on merge conflicts
- [ ] Decide what runs it, for example a T3 Code scheduled task
