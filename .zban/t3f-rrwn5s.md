---
title: Show upstream's changelog in fork releases
status: in-progress
type: feature
created_at: 2026-12-31T17:20:48Z
---

Fork releases say only "Upstream X plus the fork's changes", so the Update popover shows nothing useful. The owner wants to see what changed upstream. The fork's own changes do not need listing.

- [ ] `scripts/fork/build-release` writes upstream's notes of every nightly added since the last fork release into the release
- [ ] The app's own parser reads them: highlights and counts show in the Update popover
- [ ] Releases without new upstream changes say so
