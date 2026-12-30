# araketski/t3code fork

This fork is upstream [T3 Code](https://github.com/pingdotgg/t3code) plus features we run daily, such as a zban issue tracker. [AGENTS.md](AGENTS.md) still applies. Where this file differs, this file wins for fork work. The goal and decisions behind these rules are in [docs/fork/decisions.mara.md](docs/fork/decisions.mara.md) (GOAL-1, ADR-1 to ADR-4).

## Keep the fork delta small

- Put fork work in fork-owned paths: new packages, `scripts/fork/`, `docs/fork/`, `FORK.md`, `dev.toml`, `.zban/`, `.mara/`. Edit an upstream file only where the feature needs it, such as one registry line, and keep that edit minimal.
- Leave `t3.json` and upstream's skills in `.agents/skills/` unchanged.
- `origin` is `araketski/t3code`. `upstream` is `pingdotgg/t3code`, fetch only. Never open a pull request, issue or comment on `pingdotgg/t3code`. A fresh clone with both remotes makes `gh` default to `upstream`, so run `gh repo set-default araketski/t3code` once per clone, check `gh repo set-default --view` prints `araketski/t3code` before any `gh` write, and pass `--repo araketski/t3code` to `gh pr create`.

## Commands

`dev.toml` declares these, and `dev list` shows them. In a fresh checkout, run `dev setup`. `dev doctor` names missing programs. `dev` needs `vp` on `PATH` (`. ~/.config/vite-plus/env`).

| Command                           | Tools and environment                                                                                                                                                                       | Duration                      | Tests run         | Report format and path if any    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ----------------- | -------------------------------- |
| `dev build`                       | `vp`, Rust. Compiles the desktop app, server and web UI without packaging them                                                                                                              | About 2 min                   | No                | Console                          |
| `dev build-release`               | `gh` signed in. Runs `.github/workflows/fork-release.yml` on GitHub for `main`, so merge first. `-- --dry-run` prints the version only                                                      | About 7 min                   | No                | Prerelease on araketski/t3code   |
| `dev sync-upstream`               | `gh` signed in, `vp`, `zban`, `mara`. Merges the newest upstream nightly in its own worktree, runs `dev checks` and opens the pull request. `-- --dry-run` prints what it would merge       | About 5 min                   | Nearby tests only | Pull request on araketski/t3code |
| `dev test`                        | `vp` (Vitest)                                                                                                                                                                               | Full suite, not run in setup  | Yes               | Console                          |
| `dev check`                       | `vp run check:changed`: format, lint, knip, i18n, type check and nearby tests of the files changed against `origin/main` (pinned, so a sync branch also checks upstream's incoming changes) | About 50 s for a small change | Nearby tests only | Console                          |
| `dev check --variant assumptions` | `zban check`, `mara project validate`                                                                                                                                                       | Under 1 s                     | No                | Console                          |
| `dev checks`                      | `check` and `check --variant assumptions`                                                                                                                                                   | About 50 s                    | Nearby tests only | Console                          |

Run one test file with `dev test -- <path>`. Upstream's rule stands: do not run the full suite unless asked, and no CI runs it on the fork either.

## Verification

- Drive the web and desktop UI with upstream's `test-t3-app` skill (`.agents/skills/test-t3-app/SKILL.md`). Never point a dev server at `~/.t3/userdata`.
- Fork features ship on desktop and web only (ADR-4). Fill a pull request's **Surfaces** section for those two and write "fork: not shipped" for mobile.

## Work & intent tracking

- **Issues (`zban`):** use MCP if loaded, else CLI. Track non-trivial tasks, append proof command + verdict and tried/ruled-out approaches before closing, and file deferred work with `--discovered-from`. Commit `.zban/` updates with the change. This overrides upstream's "do not commit work artifacts" for zban and Mara records only.
- **Intent & enforcement (`.mara/`):** use MCP if loaded, else CLI. Items live in `docs/fork/*.mara.md` and cover fork decisions only. Upstream's `docs/internals/` stays upstream's record.
  - Ground before editing: `mara query view file-grounding --input path=<repo-relative-file-or-dir/>` (widen to the parent directory or `mara search` if empty) or `mara query view grounding --id <REQ-or-ADR-ID>`, then `mara get <ID>`.
  - Lock new or changed `GOAL`/`REQ`/`ADR` before writing production code (`draft` until checks land, then `accepted`).
  - Tag code and checks with `@mara implements`, `@mara enforces` or `@mara verifies`. Never strip `@mara` comments. Add the language to `[code.languages.*]` in `.mara/config.toml` with the first marker.
  - Validate before final commits: `mara project validate`. Mara writes unformatted tables, so run `vp fmt` on the changed `.mara/` and `docs/fork/` files afterwards; `dev check` fails otherwise.

## Git & hand-in

- Work in a worktree on a branch next to the main checkout (`../t3code.<topic>`), as upstream's AGENTS.md asks. Remove it after its pull request lands.
- Commit style: Conventional Commits, as upstream.
- GitHub Actions is on only for `fork-release.yml` and the `release-desktop.yml` it calls. After an upstream sync, run `gh workflow list --repo araketski/t3code` and disable any other active workflow with `gh workflow disable`.
- Default hand-in: a pull request on `araketski/t3code` against `main`. The fork has no CI for pull requests, so the pull request lists `dev checks` output and the review verdict.
- Agents merge. Once `dev checks` passes on the head and the required review has no open findings, the lead agent squash-merges with `gh pr merge <n> --repo araketski/t3code --squash --delete-branch` (sync pull requests use `--merge` to keep upstream history), then removes the worktree. The owner does not merge by hand.
- Releases: merging does not publish one. Run `dev build-release` only when the owner asks for a release. When work is finished, say what is merged but not yet released, and do not ask about it. The upstream sync threads are the exception: they ask.
- Upstream syncs: an hourly T3 Code workflow on `t3gion` (`~/.t3/workflows/upstream-sync.ts` there) runs `dev sync-upstream`'s script. When the script opens a pull request or stops, the workflow opens a thread in the "Upstream sync" sidebar group, which asks the owner whether to merge and release, or whether to fix the sync. The script merges the newest upstream nightly on `sync/upstream-<YYYYMMDD.N>` and opens the pull request (ADR-2). After a conflict or a failed check it leaves the worktree `../t3code.sync-upstream` on that machine and opens nothing, and later runs wait until that worktree is gone: finish there, run `git fetch origin` and `dev checks`, open the pull request by hand and remove the worktree and its branch. A conflict that you resolved needs a review. Never rebase or force-push `main`.
- Review: every pull request head gets an independent review before merge. Exempt: changes to `.zban/` only, and upstream sync pull requests without conflicts. Sensitive paths, where any change gets `thermo-nuclear-review`: `apps/desktop/src/updates/`, `scripts/build-desktop-artifact.ts`, `packages/issue-tracker-zban/`, `dev.toml`, `scripts/fork/`, `.github/workflows/fork-release.yml`, `packages/shared/src/cliRelease.ts`, and anything touching authentication, secrets or credentials.
- Temporary files: never hardcode `/tmp`; use writable disk-backed `$TMPDIR` (otherwise `mkdir -p -m 700 "$HOME/.tmp"` and export `TMPDIR="$HOME/.tmp"`), create scratch dirs with `mktemp -d "$TMPDIR/agent.XXXXXXXX"`, prefer `$XDG_RUNTIME_DIR` for Unix sockets, and remove your own temp files when done.

## Delegation

Defaults for the children that this project's threads start, under the names `orchestrator_capabilities` lists. A model or reasoning level named in the request overrides them. Keep three different models in the reviewer, second opinion and fallback rows, and different vendors in the first two.

| Child                   | Provider and model          | Reasoning level |
| ----------------------- | --------------------------- | --------------- |
| Worker                  | Claude `claude-opus-5-6`    | `medium`        |
| Reviewer                | Codex `gpt-6.3-astra`       | `high`          |
| Explorer (read-only)    | Claude `claude-sonnet-5-6`  | `low`           |
| Second opinion or judge | Antigravity `gemini-4-neon` | `high`          |
| Fallback                | Claude `claude-fable-5-2`   | `medium`        |

## Repo invariants & sharp edges

- Upstream's "four ways to hurt yourself" in AGENTS.md apply unchanged and win over any Increment default.
- Daily use runs the fork's AppImage against the real `~/.t3`. A fork build older than its database's migrations can fail to start. Merge upstream before going back to an older build.
