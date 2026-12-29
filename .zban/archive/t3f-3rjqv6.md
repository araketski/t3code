---
title: "Fork release flow: build, version and publish to GitHub Releases"
status: done
type: feature
created_at: 2026-12-29T20:06:03Z
closed_at: 2026-12-29T23:13:27Z
---

scripts/fork/build-release: nightly version -nightly.YYYYMMDD.N with a larger N per rebuild (ADR-3), dev build, gh release create on araketski/t3code with the AppImage and update yml. Then one test update from the installed fork build.

## Summary of Changes

`dev build-release` starts the `Fork release` workflow for `main` on GitHub Actions. It publishes the AppImage and the server archive for Linux x64 and arm64, the updater manifests, SHA256SUMS and the `update-feed` pointer (PR #3, ADR-3).

Proof:

- Releases 0.1.19-nightly.20261229.6995, .6996 and .6997 were published from `main` in 7 to 8 minutes each. Public files of all three matched their checksums and manifests. The app and server files of 6997 hold the four T3 Connect settings.
- The 6995 app on a throwaway profile logged `update available` for 6996.
- With 6996 installed on omahawk, the owner's click on Update installed 6997. The installed AppImage is byte-identical to the published one.

Tried and ruled out:

- Building on the owner's Arch machine: node-pty then needed glibc 2.42, above upstream's 2.39 limit. Releases 6993 and 6994, built that way, also lacked the T3 Connect settings and were deleted.
- Releasing from a pull request branch: GITHUB_TOKEN gets HTTP 403 when the commit's workflow files differ from main's.

The owner also updated omair's arm64 app from 6996 to 6997 with its own Update button. That file matches the published one too.
