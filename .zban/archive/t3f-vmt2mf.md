---
title: Ship the fork's server, not only its desktop app
status: done
type: feature
discovered_from: t3f-3rjqv6
created_at: 2026-12-29T20:33:59Z
closed_at: 2026-12-29T23:13:32Z
---

Goal: fork changes to the server reach the machine that runs it.

The daily setup runs the server as the systemd user service t3code.service from ~/.t3/runtime/versions, and the desktop app has localEnvironmentEnabled false. So a fork AppImage updates the UI only. Server updates download the app's exact version from pingdotgg/t3code (packages/shared/src/cliRelease.ts), where fork versions do not exist, so updating the server from a fork app fails.

- [x] Build the CLI archives for Linux x64 and arm64 and publish them with SHA256SUMS in the fork release
- [x] Point the service and the CLI at the fork: a constant in packages/shared/src/cliRelease.ts, and T3CODE_RELEASE_BASE_URL once per machine for the first switch
- [x] Prove one server update between two fork releases (done on the three real servers, with the owner's approval, not on a copy)

## Summary of Changes

The fork's servers download from the fork's releases (PR #3, ADR-3).

Proof:

- `t3 update` with T3CODE_RELEASE_BASE_URL moved omahawk, omair and t3gion from upstream's 6924 to the fork's 6996. T3 Connect came up on each.
- One click on Update in omahawk's app then moved all three servers from 6996 to 6997.

Known limits:

- The update removes older server versions. To go back, download an official version with `t3 update <version> --allow-downgrade --yes` and T3CODE_RELEASE_BASE_URL set to pingdotgg's releases. This was not tested.
- A web page offers servers only the version it was served with, as upstream does. New releases are found by the desktop app.
