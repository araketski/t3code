---
title: Show upstream's changelog in fork releases
status: done
type: feature
created_at: 2026-12-31T17:20:48Z
closed_at: 2026-12-31T17:33:42Z
---

Fork releases say only "Upstream X plus the fork's changes", so the Update popover shows nothing useful. The owner wants to see what changed upstream. The fork's own changes do not need listing.

- [x] `scripts/fork/build-release` writes upstream's notes of every nightly added since the last fork release into the release
- [x] The app's own parser reads them: highlights and counts show in the Update popover
- [x] Releases without new upstream changes say so

## Summary of Changes

`scripts/fork/build-release` collects the upstream nightlies in main that the last fork release did not have, and `scripts/fork/release-notes.ts` composes their notes in the layout that the Update popover reads. `--dry-run` prints them.

- Checks: `dev checks` passed. `normalizeDesktopUpdateReleaseNotes` read the composed notes correctly from Markdown and from GitHub's HTML, with one, several and no nightlies.
- Not checked: the popover of an installed build. The next release is the first with these notes.
- Limits: at most the newest 20 nightlies. Above 60,000 characters the full lists are replaced by links, because GitHub limits workflow inputs to 65,535.
- Ruled out: raw pull request titles in the popover for nightlies without highlights (up to 71 lines). `@` is removed from names so upstream contributors are not notified.
