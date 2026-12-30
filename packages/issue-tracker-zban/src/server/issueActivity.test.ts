import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";

import { issueActivity } from "./issueActivity.ts";
import type { LinkedThread } from "./ZbanThreads.ts";

const thread = (
  id: string,
  role: LinkedThread["role"],
  run: LinkedThread["run"],
  model = "claude-opus-5-6",
): LinkedThread => ({
  id: ThreadId.make(id),
  model,
  role,
  run,
  linkedAt: "2026-12-01T10:00:00.000Z",
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("tells who works on an issue from the threads it is linked to", () => {
  const threads = [
    thread("lead", null, "active", "gpt-6.3-astra"),
    thread("worker", "implementation", "active"),
    thread("second", "implementation", "active"),
    thread("reviewer", "review", "completed"),
    thread("tester", "test", "failed"),
    thread("researcher", "research", "stopped"),
    thread("idle", "review", null),
    thread("odd", "general", "completed"),
  ];
  const names = (closedAt: string | null, linked: ReadonlyArray<LinkedThread>) =>
    issueActivity({ closedAt }, linked).assignees.map(({ login }) => login);

  expect(issueActivity({ closedAt: null }, threads).comments.map(({ body }) => body)).toEqual([
    "Linked from <t3-thread://v1/lead>",
    "Working on it in <t3-thread://v1/worker>",
    "Working on it in <t3-thread://v1/second>",
    "Reviewed in <t3-thread://v1/reviewer>",
    "Test failed in <t3-thread://v1/tester>",
    "Research stopped in <t3-thread://v1/researcher>",
    "Linked from <t3-thread://v1/idle>",
    "Linked from <t3-thread://v1/odd>",
  ]);
  // The workers go before the thread that waits for them, and two of one model are one name.
  expect(names(null, threads)).toEqual(["Claude Opus 5.6"]);
  expect(names(null, [threads[0]!, thread("reviewer", "review", "active")])).toEqual([
    "GPT-6.3-Astra",
  ]);
  expect(names(null, [thread("done", "implementation", "completed")])).toEqual([]);
  expect(names("2026-12-02T10:00:00Z", threads)).toEqual([]);
  const earlier = { ...threads[0]!, linkedAt: "2026-11-30T10:00:00.000Z" };
  expect(
    issueActivity({ closedAt: "2026-12-02T10:00:00Z" }, [threads[3]!, earlier]).comments.map(
      ({ body }) => body,
    ),
  ).toEqual([
    "Linked from <t3-thread://v1/lead>",
    "Reviewed in <t3-thread://v1/reviewer>",
    "Closed",
  ]);
});
