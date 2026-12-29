---
title: Read-only zban issue tracker package
status: done
type: feature
created_at: 2026-12-29T20:06:03Z
closed_at: 2026-12-29T21:47:30Z
---

Add packages/issue-tracker-zban as a standalone tracker so link_issue resolves zban keys (for example bor-y8rasw) and the issue panel shows them. Start read-only: list, show, link to threads. Needs a no-secret local connection and a project binding.

## Summary of Changes

- `packages/issue-tracker-zban` lists, searches, shows and links zban issues through the typed functions of `@convesoft/zban` 2.0.0-rc.7. It runs the zban on the server's PATH and writes nothing.
- A tracker can be `local`: always connected, no secret, no credential form. A project binds to T3 project folders that hold `.zban/`.
- A key with a prefix goes only to bound trackers, never to the git host. The merged issue list keeps the same folder path on two servers apart.
- Mara: REQ-ZBAN-ISSUES and ADR-5, both accepted.

Proof on 22a6c1044e: `dev checks` passed (43 tests in 10 files). In a dev build on a copy of the T3 data, `link_issue` and `read_issue` work with a real zban key, an unknown key gets a clear not-found text, and the issue panel shows a linked issue. Reviews: security and correctness clear after two rounds of fixes, code quality clear. Not run: a packaged desktop build.

Tried and ruled out: blocking the package's install script, because its placeholder command then comes first on PATH in the package's test task; an optional dependency for Windows, which also needs a lazy import, for a platform where zban does not run; showing the git identity as the author, because zban records none; the closing time as the update time, because pages arrive by creation time.

Follow-ups: t3f-3r1pbs (write issues), t3f-szdd8p (issues that exist only on a worktree's branch).
