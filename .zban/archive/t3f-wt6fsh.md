---
title: Use a project's own .zban/ without a choice in Settings
status: done
type: feature
discovered_from: t3f-8b9rk2
created_at: 2026-12-29T21:59:02Z
closed_at: 2026-12-29T22:37:18Z
---

The owner asked: "Could this be automatic? It is always the project's folder, isn't it?" Today each project needs a folder picked in Settings → Source control & issues → zban, on every server.

Goal: a T3 project whose root folder holds `.zban/` reads its zban issues with no setup, on every machine.

Context:

- `resolveProjectTracker` in `apps/server/src/issue/IssueService.ts` resolves a project's saved binding. With no saved binding it could add zban for the project's own folder. The zban tracker already limits reads to T3 project folders that hold `.zban/`.
- ADR-5 in `docs/fork/zban-tracker.mara.md` lists "binding a project without a choice in Settings" as a non-goal, and REQ-ZBAN-ISSUES speaks of bound projects. Both need changing.
- A saved choice (Linear, Jira, or another zban folder) keeps precedence. Settings must show the automatic folder. Decide whether a project needs a way to turn it off.
- On two of the owner's servers, `zban` is installed but is not on the PATH that `t3code.service` starts with. Automatic setup would show "The zban program could not be run" there unless that is solved.

- [x] Read zban issues of a project with no saved binding
- [x] Show the automatic folder in Settings
- [x] Update ADR-5, REQ-ZBAN-ISSUES and docs/user/source-control.md
- [x] Check that servers find a zban that comes from mise or vite-plus

## Summary of Changes

- `ZbanProjectsLive.layerBindings` wraps the saved bindings and adds the project's own folder where nothing is saved and `.zban/config.toml` exists. A saved choice replaces it. There is no off switch, because the issues are read-only.
- zban folders come after the git host, so new issues without a scope still go there.
- Settings shows the automatic folder. Its item is disabled while it is the only pick, because clearing it would bring it back.
- PATH needed no change. At startup the server adds the login shell's PATH to its own (`fixPath` in `apps/server/src/os-jank.ts`). Programs that both servers had started could find zban. This was read on the servers; the feature itself has not run there yet.
- Proof on a dev build: a project with nothing chosen linked its issue, and a saved choice of another folder won.
