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
  worktreePath: null,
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
  const open = {
    state: { category: "open", name: "todo" },
    closedAt: null,
    projectFolderClosed: false,
  } as const;
  const closedAt = "2026-12-02T10:00:00Z";
  const closed = {
    state: { category: "closed", name: "done" },
    closedAt,
    projectFolderClosed: true,
  } as const;
  const names = (issue: Parameters<typeof issueActivity>[0], linked: ReadonlyArray<LinkedThread>) =>
    issueActivity(issue, linked).assignees.map(({ login }) => login);

  expect(issueActivity(open, threads).comments.map(({ body }) => body)).toEqual([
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
  expect(names(open, threads)).toEqual(["Claude Opus 5.6"]);
  expect(names(open, [threads[0]!, thread("reviewer", "review", "active")])).toEqual([
    "GPT-6.3-Astra",
  ]);
  expect(names(open, [thread("done", "implementation", "completed")])).toEqual([]);
  expect(names({ ...closed, closedAt: null }, threads)).toEqual([]);
  const earlier = { ...threads[0]!, linkedAt: "2026-11-30T10:00:00.000Z" };
  expect(issueActivity(closed, [threads[3]!, earlier]).comments.map(({ body }) => body)).toEqual([
    "Linked from <t3-thread://v1/lead>",
    "Reviewed in <t3-thread://v1/reviewer>",
    "Closed",
  ]);
  // The status decides, as a reopened issue's file can keep the old time.
  expect(issueActivity({ ...open, closedAt }, []).comments).toEqual([]);

  const worktreeClosed = { ...closed, projectFolderClosed: false } as const;
  expect(names(worktreeClosed, threads)).toEqual(["Claude Opus 5.6"]);
  expect(issueActivity(worktreeClosed, [threads[1]!]).comments.map(({ body }) => body)).toContain(
    "Closed",
  );
  expect(names({ ...closed, projectFolderClosed: true }, threads)).toEqual([]);
  expect(names({ ...open, closedAt, projectFolderClosed: true }, threads)).toEqual([
    "Claude Opus 5.6",
  ]);
});
