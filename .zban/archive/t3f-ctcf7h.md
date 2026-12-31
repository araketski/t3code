---
title: Open a zban issue's linked pull request in T3 Code, not on GitHub
status: done
type: bug
discovered_from: t3f-xd5dxa
created_at: 2026-12-31T16:44:57Z
closed_at: 2026-12-31T17:22:47Z
---

Clicking a row under "Linked pull requests" on a zban issue opens the pull request on GitHub. On a GitHub issue the same row opens the pull request view in T3 Code.

## Cause

`IssueDetailPanel.tsx` opens the row in T3 Code only when the issue's tracker is a git host (`sourceControlClients.find(reference.tracker)`), and then takes the host from the issue. zban is not a git host, so the row falls back to an external link.

## Change

When the tracker is not a git host, read the host, repository and number from the pull request's URL (`sourceControlClients.parseChangeRequestUrl`) and open the pull request view with them. A URL that no source control host parses stays an external link. Desktop and web only (ADR-4).

- [x] Clicking a zban issue's linked pull request opens the pull request view in T3 Code
- [x] A GitHub issue's linked pull request opens as before
- [x] A URL that no host parses still opens externally

## Summary of Changes

When the tracker is not a git host, `IssueDetailPanel.tsx` sends the click through `pullRequestLinkPanelTarget`, the resolver that thread and PR links already use. The project that owns the repository opens the pull request view. A URL that no project can read opens in the browser. Git-host trackers keep their old path.

Proof:

- The browser test asserts the owning project (project-2) and the browser fallback. It failed when the click used the issue's project.
- `dev checks` passed.
- Clicking PR #95 in a dev build opened it in a T3 Code tab.

Review: Codex gpt-6.3-astra, two rounds.

- Round 1: the cross-repo project problem, fixed.
- Round 2, declined: a zban folder with no remote and no tracked repositories can be lent as the host project for a PR that no project owns. The thread PR panel and the PR page already behave this way (`lendHostProject: true`), and every zban project here has a remote.

Mara: REQ-ZBAN-ISSUES.
