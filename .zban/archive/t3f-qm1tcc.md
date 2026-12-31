---
title: Show a zban issue's links as a section like "Linked pull requests"
status: done
type: feature
discovered_from: t3f-0c0fqx
created_at: 2026-12-31T16:45:04Z
closed_at: 2026-12-31T17:22:42Z
---

The issue panel shows a zban issue's links (parent, children, blocked by, related, discovered) as Markdown at the end of the description: a bullet list with the key as code, the title and "(Done)". The "Linked pull requests" section below it shows rows with a state icon, a truncated title, the reference on the right, and a hover background. The owner wants the links to look like that section.

## Change

- One more optional field on `STANDALONE_TRACKERS` in `issuePresentation.tsx`, rendered once after the description in `IssueDetailPanel.tsx`, as `HeaderExtra` is.
- zban's section, in a fork file, reads the groups from the generated footer (`generatedFooter.ts`, the same source as the meter) and draws one row per linked issue: state icon, title, key on the right, the same hover, and a click that opens the issue in the panel. Each relation group has its label; children keep "4 of 4 closed".
- The panel hides the generated Links part of the description. `read_issue` keeps the body as it is, so agents still read the links.

No change to `packages/contracts` (ADR-1). Desktop and web only (ADR-4).

- [x] A zban issue with links shows a "Linked issues" section with rows like the pull request rows
- [x] The description no longer shows the Links list, and `read_issue` still returns it
- [x] Clicking a row opens the linked issue in the panel
- [x] Text that the issue's author wrote never becomes a row
- [x] Before and after screenshots in the pull request

## Summary of Changes

The owner then asked for one collapsible section per relation (Parent, Children, Blocked by, Blocks, Related, Discovered from, Discovered) and no "Links" heading. Each section reuses `PullRequestSection`.

- `generatedFooter.ts` gained `readFooterLinks` and `bodyWithoutFooter`, which parse the footer only. Any line that does not match gives no rows.
- `client-runtime` now exports `./zban-issue-footer`.
- `ZbanIssueLinkSections.tsx` draws the sections. `issuePresentation.tsx` gained optional `Sections` and `displayBody`.
- `IssueDetailPanel.tsx` renders the sections and hides the footer, but only where the panel can open an issue (`onSelectIssue`). The workflow inbox keeps the Markdown links.

Proof:

- `issueBody.test.ts` has a round trip through `formatIssueBody`, including an author decoy.
- `IssueDetailPanel.browser.test.tsx` has the sections test and the inbox test. It failed with the sections removed.
- `dev checks` passed.
- Checked on a dev build with a copy of the T3 data (epic t3f-46b71s).
- Codex gpt-6.3-astra thermo-nuclear-review: two Mediums on the first head, both fixed. The re-review raised one Medium, declined; see t3f-ctcf7h.

Mara: REQ-ZBAN-ISSUES, REQ-ZBAN-ACTIVITY.
