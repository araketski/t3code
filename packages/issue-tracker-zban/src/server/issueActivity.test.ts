import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";

import { issueActivity } from "./issueActivity.ts";
import type { IssueToolCall, IssueToolChanges, LinkedThread } from "./ZbanThreads.ts";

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
  issueCount: 1,
  pullRequests: [],
});

const noChanges: IssueToolChanges = {
  title: null,
  status: null,
  type: null,
  priority: null,
  parent: null,
  noParent: false,
  discoveredFrom: null,
  noDiscoveredFrom: false,
  addBlockedBy: [],
  removeBlockedBy: [],
  addRelated: [],
  removeRelated: [],
  addTag: [],
  removeTag: [],
  append: null,
  body: null,
  replaceOld: [],
  replaceNew: [],
  handoff: null,
  noHandoff: false,
};

const call = (
  overrides: Omit<Partial<IssueToolCall>, "changes"> & {
    readonly changes?: Partial<IssueToolChanges>;
  } = {},
): IssueToolCall => {
  const { changes, ...rest } = overrides;
  return {
    id: "call-1",
    threadId: ThreadId.make("worker"),
    model: "claude-opus-5-6",
    at: "2026-12-01T10:05:00.000Z",
    action: "update",
    outputClosedAt: null,
    ...rest,
    changes: { ...noChanges, ...changes },
  };
};

const openIssue = {
  state: { category: "open", name: "todo" },
  closedAt: null,
  projectFolderClosed: false,
} as const;

const closedIssue = (closedAt: string) =>
  ({
    state: { category: "closed", name: "done" },
    closedAt,
    projectFolderClosed: true,
  }) as const;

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
    issueActivity(issue, linked, [], "/work/app").assignees.map(({ login }) => login);

  expect(issueActivity(open, threads, [], "/work/app").comments.map(({ body }) => body)).toEqual([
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
  expect(
    issueActivity(closed, [threads[3]!, earlier], [], "/work/app").comments.map(({ body }) => body),
  ).toEqual([
    "Linked from <t3-thread://v1/lead>",
    "Reviewed in <t3-thread://v1/reviewer>",
    "Closed",
  ]);
  // The status decides, as a reopened issue's file can keep the old time.
  expect(issueActivity({ ...open, closedAt }, [], [], "/work/app").comments).toEqual([]);

  const worktreeClosed = { ...closed, projectFolderClosed: false } as const;
  expect(names(worktreeClosed, threads)).toEqual(["Claude Opus 5.6"]);
  expect(
    issueActivity(worktreeClosed, [threads[1]!], [], "/work/app").comments.map(({ body }) => body),
  ).toContain("Closed");
  expect(names({ ...closed, projectFolderClosed: true }, threads)).toEqual([]);
  expect(names({ ...open, closedAt, projectFolderClosed: true }, threads)).toEqual([
    "Claude Opus 5.6",
  ]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("shows recorded calls chronologically with model fallback, tasks, and folded sections", () => {
  const linked = thread("worker", "implementation", "active", "claude-opus-5-6");
  const created = call({
    id: "create-1",
    action: "create",
    model: "gpt-6.3-astra",
    at: "2026-12-01T10:01:00.000Z",
  });
  const updated = call({
    id: "update-1",
    model: null,
    at: "2026-12-01T10:05:00.000Z",
    changes: {
      replaceOld: ["- [ ] First task"],
      replaceNew: ["- [x] First task"],
      title: "Renamed",
      append: "## Summary\n\nDone.",
    },
  });
  const activity = issueActivity(openIssue, [linked], [updated, created], "/work/app");

  expect(activity.comments.map(({ id, body }) => ({ id, body }))).toEqual([
    { id: "worker", body: "Working on it in <t3-thread://v1/worker>" },
    { id: "call:create-1", body: "Created in <t3-thread://v1/worker>" },
    {
      id: "call:update-1",
      body: 'Ticked 1 task, renamed to "Renamed", added Summary in <t3-thread://v1/worker>\n\n- First task\n\n<details><summary>Summary</summary>\n\n```markdown\n## Summary\n\nDone.\n```\n\n</details>',
    },
  ]);
  expect(activity.comments.map(({ author }) => author?.login)).toEqual([
    "Claude Opus 5.6",
    "GPT-6.3-Astra",
    "Claude Opus 5.6",
  ]);
  expect(activity.assignees).toEqual(issueActivity(openIssue, [linked], [], "/work/app").assignees);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("folds a closing-only call into the single closed entry and prunes its plain link", () => {
  const closedAt = "2026-12-02T10:00:00Z";
  const closing = call({
    id: "close-1",
    threadId: ThreadId.make("worker"),
    model: "gpt-6.3-astra",
    at: "2026-12-02T10:00:00.800Z",
    changes: { status: "done" },
    outputClosedAt: closedAt,
  });
  const activity = issueActivity(
    closedIssue(closedAt),
    [thread("worker", null, "completed")],
    [closing],
    "/work/app",
  );

  expect(activity.comments).toEqual([
    {
      id: "closed",
      author: { login: "GPT-6.3-Astra", name: null, avatarUrl: null },
      body: "Closed in <t3-thread://v1/worker>",
      createdAt: closedAt,
      url: null,
    },
  ]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("sorts a combined closing call's changes just before the closed entry", () => {
  const closedAt = "2026-12-02T10:00:00Z";
  const closing = call({
    id: "close-combined",
    threadId: ThreadId.make("worker"),
    model: "claude-opus-5-6",
    at: "2026-12-02T10:00:00.800Z",
    changes: {
      replaceOld: ["- [ ] Ship it"],
      replaceNew: ["- [x] Ship it"],
      status: "done",
    },
    outputClosedAt: closedAt,
  });
  const activity = issueActivity(
    closedIssue(closedAt),
    [thread("worker", "implementation", "completed")],
    [closing],
    "/work/app",
  );

  expect(activity.comments.map(({ id, body, createdAt }) => ({ id, body, createdAt }))).toEqual([
    {
      id: "worker",
      body: "Worked on it in <t3-thread://v1/worker>",
      createdAt: "2026-12-01T10:00:00.000Z",
    },
    {
      id: "call:close-combined",
      body: "Ticked 1 task in <t3-thread://v1/worker>\n\n- Ship it",
      createdAt: closedAt,
    },
    {
      id: "closed",
      body: "Closed in <t3-thread://v1/worker>",
      createdAt: closedAt,
    },
  ]);
  expect(
    [...activity.comments]
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .map(({ id }) => id),
  ).toEqual(["worker", "call:close-combined", "closed"]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("keeps an earlier undone closing as an ordinary status change", () => {
  const closedAt = "2026-12-02T10:00:00Z";
  const earlier = call({
    id: "close-earlier",
    threadId: ThreadId.make("first"),
    model: "gpt-6.3-astra",
    at: "2026-12-01T15:00:00.000Z",
    changes: { status: "done" },
    outputClosedAt: "2026-12-01T15:00:00Z",
  });
  const final = call({
    id: "close-final",
    threadId: ThreadId.make("worker"),
    model: null,
    at: "2026-12-02T10:00:00.300Z",
    changes: { status: "done" },
    outputClosedAt: closedAt,
  });
  const activity = issueActivity(
    closedIssue(closedAt),
    [
      thread("first", "implementation", "completed"),
      thread("worker", "implementation", "completed"),
    ],
    [earlier, final],
    "/work/app",
  );

  expect(
    activity.comments.map(({ id, body, author }) => ({ id, body, login: author?.login })),
  ).toEqual([
    { id: "first", body: "Worked on it in <t3-thread://v1/first>", login: "Claude Opus 5.6" },
    { id: "worker", body: "Worked on it in <t3-thread://v1/worker>", login: "Claude Opus 5.6" },
    {
      id: "call:close-earlier",
      body: "Moved to done in <t3-thread://v1/first>",
      login: "GPT-6.3-Astra",
    },
    { id: "closed", body: "Closed in <t3-thread://v1/worker>", login: "Claude Opus 5.6" },
  ]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("matches a closing call without output closed_at within ten seconds", () => {
  const closedAt = "2026-12-02T10:00:00Z";
  const within = call({
    id: "close-within",
    threadId: ThreadId.make("worker"),
    model: "claude-opus-5-6",
    at: "2026-12-02T10:00:09.000Z",
    changes: { status: "done" },
    outputClosedAt: null,
  });
  const matched = issueActivity(
    closedIssue(closedAt),
    [thread("worker", "implementation", "completed")],
    [within],
    "/work/app",
  );
  expect(matched.comments.map(({ id, body }) => ({ id, body }))).toEqual([
    { id: "worker", body: "Worked on it in <t3-thread://v1/worker>" },
    { id: "closed", body: "Closed in <t3-thread://v1/worker>" },
  ]);

  const outside = call({
    id: "close-outside",
    threadId: ThreadId.make("worker"),
    model: "claude-opus-5-6",
    at: "2026-12-02T10:00:11.000Z",
    changes: { status: "done" },
    outputClosedAt: null,
  });
  const unmatched = issueActivity(
    closedIssue(closedAt),
    [thread("worker", "implementation", "completed")],
    [outside],
    "/work/app",
  );
  expect(
    unmatched.comments.map(({ id, body, author }) => ({ id, body, login: author?.login })),
  ).toEqual([
    { id: "worker", body: "Worked on it in <t3-thread://v1/worker>", login: "Claude Opus 5.6" },
    { id: "closed", body: "Closed", login: "zban" },
    {
      id: "call:close-outside",
      body: "Moved to done in <t3-thread://v1/worker>",
      login: "Claude Opus 5.6",
    },
  ]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("shows a single zban-authored closed entry when no call closed the issue", () => {
  const closedAt = "2026-12-02T10:00:00Z";
  expect(issueActivity(closedIssue(closedAt), [], [], "/work/app").comments).toEqual([
    {
      id: "closed",
      author: { login: "zban", name: null, avatarUrl: null },
      body: "Closed",
      createdAt: closedAt,
      url: null,
    },
  ]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("prunes plain linked entries only for threads with recorded activity", () => {
  const linked = thread("linked", null, "completed", "claude-opus-5-6");
  const idle = thread("idle", null, "completed", "gpt-6.3-astra");
  const bookkeeping = thread("bookkeeping", null, "completed");
  const worker = thread("worker", "implementation", "completed");
  const reviewer = thread("review", "review", "completed");
  const calls = [
    call({
      id: "linked-change",
      threadId: linked.id,
      at: "2026-12-01T10:05:00.000Z",
      changes: { priority: "high" },
    }),
    call({
      id: "bookkeeping-only",
      threadId: bookkeeping.id,
      at: "2026-12-01T10:06:00.000Z",
      changes: { noHandoff: true },
    }),
    call({
      id: "worker-change",
      threadId: worker.id,
      at: "2026-12-01T10:07:00.000Z",
      changes: { priority: "low" },
    }),
    call({
      id: "review-change",
      threadId: reviewer.id,
      at: "2026-12-01T10:08:00.000Z",
      changes: { priority: "high" },
    }),
  ];
  const activity = issueActivity(
    openIssue,
    [linked, idle, bookkeeping, worker, reviewer],
    calls,
    "/work/app",
  );

  expect(activity.comments.map(({ id }) => id)).toEqual([
    "idle",
    "bookkeeping",
    "worker",
    "review",
    "call:linked-change",
    "call:worker-change",
    "call:review-change",
  ]);
  expect(activity.comments.find(({ id }) => id === "idle")).toMatchObject({
    author: { login: "GPT-6.3-Astra" },
    body: "Linked from <t3-thread://v1/idle>",
  });
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("keeps closing attribution on the original closer when a later call changes done to cancelled", () => {
  const closedAt = "2026-12-02T10:00:00Z";
  const firstCloser = call({
    id: "close-done",
    threadId: ThreadId.make("first"),
    model: "claude-opus-5-6",
    at: "2026-12-02T10:00:00.400Z",
    changes: { status: "done" },
    outputClosedAt: closedAt,
  });
  const laterCancel = call({
    id: "later-cancel",
    threadId: ThreadId.make("second"),
    model: "gpt-6.3-astra",
    at: "2026-12-03T12:00:00.000Z",
    changes: { append: "## Note\n\nSuperseded.", status: "cancelled" },
    outputClosedAt: closedAt,
  });
  const activity = issueActivity(
    closedIssue(closedAt),
    [thread("first", null, "completed"), thread("second", null, "completed")],
    [firstCloser, laterCancel],
    "/work/app",
  );

  expect(
    activity.comments.map(({ id, author, createdAt, body }) => ({
      id,
      author: author?.login,
      createdAt,
      firstLine: body.split("\n")[0],
    })),
  ).toEqual([
    {
      id: "closed",
      author: "Claude Opus 5.6",
      createdAt: closedAt,
      firstLine: "Closed in <t3-thread://v1/first>",
    },
    {
      id: "call:later-cancel",
      author: "GPT-6.3-Astra",
      createdAt: "2026-12-03T12:00:00.000Z",
      firstLine: "Added Note, moved to cancelled in <t3-thread://v1/second>",
    },
  ]);

  // Same guarantee when the original closing call had its output omitted.
  const omittedOutputActivity = issueActivity(
    closedIssue(closedAt),
    [thread("first", null, "completed"), thread("second", null, "completed")],
    [{ ...firstCloser, outputClosedAt: null }, laterCancel],
    "/work/app",
  );
  expect(omittedOutputActivity.comments.map(({ id, body }) => [id, body.split("\n")[0]])).toEqual([
    ["closed", "Closed in <t3-thread://v1/first>"],
    ["call:later-cancel", "Added Note, moved to cancelled in <t3-thread://v1/second>"],
  ]);

  // A close -> reopen -> close sequence within 10s credits the post-reopen closer even without output.
  const fastReopenClose = issueActivity(
    closedIssue("2026-12-02T10:00:05Z"),
    [thread("first", null, "completed"), thread("second", null, "completed")],
    [
      call({
        id: "fast-close-1",
        threadId: ThreadId.make("first"),
        at: "2026-12-02T10:00:01.000Z",
        changes: { status: "done" },
        outputClosedAt: null,
      }),
      call({
        id: "fast-reopen",
        threadId: ThreadId.make("first"),
        at: "2026-12-02T10:00:03.000Z",
        changes: { status: "in-progress" },
        outputClosedAt: null,
      }),
      call({
        id: "fast-close-2",
        threadId: ThreadId.make("second"),
        at: "2026-12-02T10:00:05.200Z",
        changes: { status: "done" },
        outputClosedAt: "2026-12-02T10:00:05Z",
      }),
    ],
    "/work/app",
  );
  expect(fastReopenClose.comments.map(({ id, body }) => [id, body])).toEqual([
    ["call:fast-close-1", "Moved to done in <t3-thread://v1/first>"],
    ["call:fast-reopen", "Moved to in-progress in <t3-thread://v1/first>"],
    ["closed", "Closed in <t3-thread://v1/second>"],
  ]);

  // Even when an older combined closing call precedes >200 later updates, total call entries stay <= 200.
  const oldCombinedClose = call({
    id: "old-close",
    threadId: ThreadId.make("first"),
    at: "2026-12-02T10:00:00.400Z",
    changes: { status: "done", priority: "high" },
    outputClosedAt: closedAt,
  });
  const manyUpdates = Array.from({ length: 205 }, (_, i) =>
    call({
      id: `u-${i}`,
      threadId: ThreadId.make("second"),
      at: `2026-12-03T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
      changes: { priority: "low" },
    }),
  );
  const capped = issueActivity(
    closedIssue(closedAt),
    [thread("first", null, "completed"), thread("second", null, "completed")],
    [oldCombinedClose, ...manyUpdates],
    "/work/app",
  );
  const callComments = capped.comments.filter(({ id }) => id.startsWith("call:"));
  expect(callComments.length).toBe(200);
  expect(callComments[0]?.id).toBe("call:old-close");
  expect(capped.comments.find(({ id }) => id === "closed")?.body).toBe(
    "Closed in <t3-thread://v1/first>",
  );
});
