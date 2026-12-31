---
title: Open a zban issue's linked pull request in T3 Code, not on GitHub
status: todo
type: bug
discovered_from: t3f-xd5dxa
created_at: 2026-12-31T16:44:57Z
---

Clicking a row under "Linked pull requests" on a zban issue opens the pull request on GitHub. On a GitHub issue the same row opens the pull request view in T3 Code.

## Cause

`IssueDetailPanel.tsx` opens the row in T3 Code only when the issue's tracker is a git host (`sourceControlClients.find(reference.tracker)`), and then takes the host from the issue. zban is not a git host, so the row falls back to an external link.

## Change

When the tracker is not a git host, read the host, repository and number from the pull request's URL (`sourceControlClients.parseChangeRequestUrl`) and open the pull request view with them. A URL that no source control host parses stays an external link. Desktop and web only (ADR-4).

- [ ] Clicking a zban issue's linked pull request opens the pull request view in T3 Code
- [ ] A GitHub issue's linked pull request opens as before
- [ ] A URL that no host parses still opens externally
