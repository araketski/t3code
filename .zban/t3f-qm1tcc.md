---
title: Show a zban issue's links as a section like "Linked pull requests"
status: todo
type: feature
discovered_from: t3f-0c0fqx
created_at: 2026-12-31T16:45:04Z
---

The issue panel shows a zban issue's links (parent, children, blocked by, related, discovered) as Markdown at the end of the description: a bullet list with the key as code, the title and "(Done)". The "Linked pull requests" section below it shows rows with a state icon, a truncated title, the reference on the right, and a hover background. The owner wants the links to look like that section.

## Change

- One more optional field on `STANDALONE_TRACKERS` in `issuePresentation.tsx`, rendered once after the description in `IssueDetailPanel.tsx`, as `HeaderExtra` is.
- zban's section, in a fork file, reads the groups from the generated footer (`generatedFooter.ts`, the same source as the meter) and draws one row per linked issue: state icon, title, key on the right, the same hover, and a click that opens the issue in the panel. Each relation group has its label; children keep "4 of 4 closed".
- The panel hides the generated Links part of the description. `read_issue` keeps the body as it is, so agents still read the links.

No change to `packages/contracts` (ADR-1). Desktop and web only (ADR-4).

- [ ] A zban issue with links shows a "Linked issues" section with rows like the pull request rows
- [ ] The description no longer shows the Links list, and `read_issue` still returns it
- [ ] Clicking a row opens the linked issue in the panel
- [ ] Text that the issue's author wrote never becomes a row
- [ ] Before and after screenshots in the pull request
