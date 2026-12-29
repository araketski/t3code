---
title: "Fork release flow: build, version and publish to GitHub Releases"
status: in-progress
type: feature
created_at: 2026-12-29T20:06:03Z
---

scripts/fork/build-release: nightly version -nightly.YYYYMMDD.N with a larger N per rebuild (ADR-3), dev build, gh release create on araketski/t3code with the AppImage and update yml. Then one test update from the installed fork build.
