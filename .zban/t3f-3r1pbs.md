---
title: Change zban issues from T3 Code
status: draft
type: feature
discovered_from: t3f-8b9rk2
created_at: 2026-12-29T21:13:17Z
---

The zban tracker is read-only (ADR-5 lists writing as a non-goal). Creating issues, editing them and changing their status from the issue panel and the MCP issue tools would need write functions in `@convesoft/zban`, which has only reads.

Decide first whether this is wanted: agents already write issues through zban's own MCP server.
