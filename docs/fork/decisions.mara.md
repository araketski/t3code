<a id="01MB1PGJSR2TDFYMB9ZQZM1D0J"></a>

## Run a daily T3 Code fork that tracks upstream cheaply

| Type   | Goal     |
| ------ | -------- |
| ID     | GOAL-1   |
| Status | Accepted |

This fork adds features we need, such as a zban issue tracker, and otherwise stays upstream T3 Code. Every fork change should keep the next upstream merge easy: the fork delta stays small and lives in fork-owned paths.

---

<a id="01MB1PGK0BXQF383KMATHCF4T8"></a>

## Fork rules live in fork-owned files

| Type           | Decision                              |
| -------------- | ------------------------------------- |
| ID             | ADR-1                                 |
| Status         | Accepted                              |
| Contributes to | [GOAL-1](#01MB1PGJSR2TDFYMB9ZQZM1D0J) |

Fork guidance lives in FORK.md, dev.toml, .zban/, .mara/ and docs/fork/. Upstream files get at most one appended line, such as the FORK.md pointer at the end of AGENTS.md. t3.json and upstream's repo skills stay unchanged.

Non-goals: restructuring AGENTS.md to the Increment template; reducing t3.json to the dev setup hook.

Rejected: editing AGENTS.md in place (conflicts on most upstream merges); a CLAUDE.md-only import (Codex and other agents would miss it).

---

<a id="01MB1PGK1QGK7ME5QE8PXDZTQS"></a>

## Upstream syncs land as merge pull requests

| Type           | Decision                              |
| -------------- | ------------------------------------- |
| ID             | ADR-2                                 |
| Status         | Accepted                              |
| Contributes to | [GOAL-1](#01MB1PGJSR2TDFYMB9ZQZM1D0J) |

A sync branch merges the commit of upstream's newest nightly into the fork's main and lands through a pull request on araketski/t3code. An hourly T3 Code workflow on the owner's always-on machine, ~/.t3/workflows/upstream-sync.ts, runs the script that opens it. The script stops at a conflict or a failed check. The workflow starts an agent only when there is something to decide: it asks the owner whether to merge and release the pull request, or whether to fix a stopped sync. main is never force-pushed. git diff upstream/main...main shows the fork delta.

Non-goals: a linear fork history.

Rejected: a webhook (only an admin of the upstream repository can add one, and GitHub does not tell a fork about upstream's changes); a scheduled agent (it costs a turn even when nothing is new); upstream/main's tip (it holds commits that upstream has not released yet); a GitHub Actions schedule (dev, zban and mara are not on its runners, and it cannot hand a conflict to an agent); rebasing the fork stack in a pull request (the rebased commits duplicate the ones already on main, so landing it needs a force-push of main).

---

<a id="01MB1PGK34777S1VYT3789091H"></a>

## App and server updates come from the fork's GitHub Releases

| Type           | Decision                              |
| -------------- | ------------------------------------- |
| ID             | ADR-3                                 |
| Status         | Accepted                              |
| Contributes to | [GOAL-1](#01MB1PGJSR2TDFYMB9ZQZM1D0J) |

The desktop app and the server both update from releases of the public fork. Every release carries the AppImage and the server archive for Linux x64 and arm64, because the owner's three machines need them, and the app's Update button moves the servers too. GitHub Actions builds each release from main with upstream's release-desktop.yml. All other inherited workflows stay disabled.

Versions keep upstream's nightly shape, -nightly.YYYYMMDD.N, with a larger N for each rebuild of the same upstream version.

Non-goals: a private fork; signing; macOS, Windows, deb and pacman packages.

Rejected: building on the owner's machines (their glibc is too new for the packaged binaries, and arm64 needs a second machine for each release); a local update server (needs a running service); the managed-policy feed URL (shows a managed-by-organization notice); a version suffix such as .zban.1 (moves the build off the nightly channel).

---

<a id="01MB1PGK9CP1B7PPSJGAR7E4FB"></a>

## Fork features ship on desktop and web only

| Type           | Decision                              |
| -------------- | ------------------------------------- |
| ID             | ADR-4                                 |
| Status         | Accepted                              |
| Contributes to | [GOAL-1](#01MB1PGJSR2TDFYMB9ZQZM1D0J) |

Fork changes cover the desktop app and the web UI it bundles. The mobile apps come from the stores and talk to the fork's server unchanged, so fork features need no mobile client work. Upstream's client parity rule still applies to changes meant for upstream.

Non-goals: building apps/mobile or apps/mobile-nitro.

Rejected: full upstream client parity for fork-only features (no one ships the fork's mobile builds).
