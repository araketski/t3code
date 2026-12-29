---
title: Ship the fork's server, not only its desktop app
status: todo
type: feature
discovered_from: t3f-3rjqv6
created_at: 2026-12-29T20:33:59Z
---

Goal: fork changes to the server reach the machine that runs it.

The daily setup runs the server as the systemd user service t3code.service from ~/.t3/runtime/versions, and the desktop app has localEnvironmentEnabled false. So a fork AppImage updates the UI only. Server updates download the app's exact version from pingdotgg/t3code (packages/shared/src/cliRelease.ts), where fork versions do not exist, so updating the server from a fork app fails.

- [ ] Build the Linux x64 CLI archive (scripts/build-cli-archive.ts) and publish it with SHA256SUMS in the fork release
- [ ] Point the service and the CLI at the fork with T3CODE_RELEASE_BASE_URL=https://github.com/araketski/t3code/releases/download
- [ ] Prove one server update between two fork releases on a copy of the data
