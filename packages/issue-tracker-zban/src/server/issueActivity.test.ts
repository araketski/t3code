import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";

import { issueActivity, issueLinkedPullRequests } from "./issueActivity.ts";
import type {
  IssueToolCall,
  IssueToolChanges,
  LinkedThread,
  LinkedThreadPullRequest,
} from "./ZbanThreads.ts";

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

const pullRequest = (
  number: number,
  overrides: Partial<LinkedThreadPullRequest> = {},
): LinkedThreadPullRequest => {
  const repository = overrides.repository ?? "araketski/t3code";
  return {
    key: `github.com/${repository.toLowerCase()}#${number}`,
    repository,
    number,
    url: `https://github.com/araketski/t3code/pull/${number}`,
    title: `Pull request ${number}`,
    headBranch: `fix/${number}`,
    state: "open",
    isDraft: false,
    linkedAt: "2026-12-01T10:00:00.000Z",
    syncedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
};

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
  key: "APP-AAAAAA",
  state: { category: "open", name: "todo" },
  closedAt: null,
  projectFolderClosed: false,
  body: "",
} as const;

const closedIssue = (closedAt: string) =>
  ({
    key: "APP-AAAAAA",
    state: { category: "closed", name: "done" },
    closedAt,
    projectFolderClosed: true,
    body: "",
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
    key: "APP-AAAAAA",
    state: { category: "open", name: "todo" },
    closedAt: null,
    projectFolderClosed: false,
    body: "",
  } as const;
  const closedAt = "2026-12-02T10:00:00Z";
  const closed = {
    key: "APP-AAAAAA",
    state: { category: "closed", name: "done" },
    closedAt,
    projectFolderClosed: true,
    body: "",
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

  const worktreeClosed = {
    ...closed,
    key: "APP-AAAAAA",
    projectFolderClosed: false,
  } as const;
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
      body: "Moved to Done in <t3-thread://v1/first>",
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
      body: "Moved to Done in <t3-thread://v1/worker>",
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
      firstLine: "Added Note, moved to Cancelled in <t3-thread://v1/second>",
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
    ["call:later-cancel", "Added Note, moved to Cancelled in <t3-thread://v1/second>"],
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
    ["call:fast-close-1", "Moved to Done in <t3-thread://v1/first>"],
    ["call:fast-reopen", "Moved to In progress in <t3-thread://v1/first>"],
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

// @mara verifies REQ-ZBAN-ACTIVITY
it("includes all pull requests from a single-issue thread with exact state and draft flag", () => {
  const linked = {
    ...thread("worker", "implementation", "active"),
    issueCount: 1,
    pullRequests: [
      pullRequest(11, {
        title: "Draft follow-up",
        state: "closed",
        isDraft: true,
        linkedAt: "2026-12-01T10:00:00.000Z",
      }),
      pullRequest(12, {
        title: "Ship linked pull requests",
        state: "merged",
        isDraft: false,
        linkedAt: "2026-12-02T10:00:00.000Z",
      }),
    ],
  };

  expect(issueActivity(openIssue, [linked], [], "/work/app").linkedPullRequests).toEqual([
    {
      repository: "araketski/t3code",
      number: 12,
      title: "Ship linked pull requests",
      url: "https://github.com/araketski/t3code/pull/12",
      state: "merged",
      isDraft: false,
      closesIssue: false,
    },
    {
      repository: "araketski/t3code",
      number: 11,
      title: "Draft follow-up",
      url: "https://github.com/araketski/t3code/pull/11",
      state: "closed",
      isDraft: true,
      closesIssue: false,
    },
  ]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("filters pull requests on multi-issue threads to those naming the issue key", () => {
  const linked = {
    ...thread("worker", "implementation", "active"),
    issueCount: 2,
    pullRequests: [
      pullRequest(1, {
        title: "Fix APP-AAAAAA crash",
        linkedAt: "2026-12-01T10:05:00.000Z",
      }),
      pullRequest(2, {
        title: "Refactor",
        headBranch: "feature/app-aaaaaa-fix",
        linkedAt: "2026-12-01T10:04:00.000Z",
      }),
      pullRequest(3, { title: "Unrelated", headBranch: "fix/other" }),
      pullRequest(4, { title: "Collision app-aaaaaa1" }),
      pullRequest(5, { title: "Collision xapp-aaaaaa" }),
      pullRequest(6, { title: null, headBranch: null }),
    ],
  };

  expect(issueLinkedPullRequests("APP-AAAAAA", [linked]).map(({ number }) => number)).toEqual([
    1, 2,
  ]);

  const dotted = {
    ...thread("dotted", "implementation", "active"),
    issueCount: 2,
    pullRequests: [
      pullRequest(10, { title: "Fix appXv2", linkedAt: "2026-12-01T10:06:00.000Z" }),
      pullRequest(11, { title: "Fix app.v2", linkedAt: "2026-12-01T10:05:00.000Z" }),
    ],
  };
  expect(issueLinkedPullRequests("APP.V2", [dotted]).map(({ number }) => number)).toEqual([11]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("shows a pull request that the issue body names by URL or number on a multi-issue thread", () => {
  const linked = {
    ...thread("worker", "implementation", "active"),
    issueCount: 2,
    pullRequests: [
      pullRequest(10, { title: "Refactor", headBranch: "fix/refactor" }),
      pullRequest(11, { title: "Ship", headBranch: "fix/ship" }),
      pullRequest(12, { title: "Docs", headBranch: "fix/docs" }),
      pullRequest(13, { title: "Other", headBranch: "fix/other" }),
    ],
  };
  const body = [
    "See HTTPS://GITHUB.COM/Araketski/T3Code/pull/10/ for the refactor.",
    "Then PR #11 and finally #12.",
  ].join("\n");

  expect(
    issueActivity({ ...openIssue, body }, [linked], [], "/work/app").linkedPullRequests.map(
      ({ number }) => number,
    ),
  ).toEqual([12, 11, 10]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("bounds a pull request number named in the issue body", () => {
  const three = pullRequest(3, { title: "Small change", headBranch: "fix/small" });
  const thirtyOne = pullRequest(31, { title: "Big change", headBranch: "fix/big" });
  const linked = {
    ...thread("worker", "implementation", "active"),
    issueCount: 2,
    pullRequests: [thirtyOne],
  };

  expect(issueLinkedPullRequests("APP-AAAAAA", [linked], "Fixes #3")).toEqual([]);
  expect(issueLinkedPullRequests("APP-AAAAAA", [linked], "Fixes PR #3")).toEqual([]);
  expect(
    issueLinkedPullRequests("APP-AAAAAA", [linked], "Fixes #31").map(({ number }) => number),
  ).toEqual([31]);

  const both = { ...linked, pullRequests: [three, thirtyOne] };
  expect(
    issueLinkedPullRequests("APP-AAAAAA", [both], "Fixes #3").map(({ number }) => number),
  ).toEqual([3]);
  // A color, an anchor or another repository's number is not this pull request.
  for (const text of [
    "Use #3b82f6 for icons",
    "See other/project#3",
    "Read page#3",
    "Fixes #3_x",
    "Follow [step 3](#3-setup)",
    "It&#3;s an entity",
    "Follow [step 3](#3)",
    "Follow [step 3](#3.1)",
    'Follow [step 3](#3 "Setup")',
    "Follow [step 3]( #3 )",
  ]) {
    expect(issueLinkedPullRequests("APP-AAAAAA", [both], text)).toEqual([]);
  }
  expect(
    issueLinkedPullRequests("APP-AAAAAA", [both], "(#3).").map(({ number }) => number),
  ).toEqual([3]);
  // A pull request's own sub-page names it; a longer number does not.
  expect(
    issueLinkedPullRequests(
      "APP-AAAAAA",
      [both],
      "Files: https://github.com/araketski/t3code/pull/3/files",
    ).map(({ number }) => number),
  ).toEqual([3]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("matches a number shared across repositories only by URL", () => {
  const githubPr = pullRequest(3, {
    repository: "araketski/t3code",
    url: "https://github.com/araketski/t3code/pull/3",
    title: "GitHub change",
    headBranch: "fix/github",
    linkedAt: "2026-12-01T10:05:00.000Z",
  });
  const otherRepo = pullRequest(3, {
    key: "github.com/other/repo#3",
    repository: "other/repo",
    url: "https://github.com/other/repo/pull/3",
    title: "Other change",
    headBranch: "fix/other",
    linkedAt: "2026-12-01T10:04:00.000Z",
  });
  const linked = {
    ...thread("worker", "implementation", "active"),
    issueCount: 2,
    pullRequests: [githubPr, otherRepo],
  };

  expect(issueLinkedPullRequests("APP-AAAAAA", [linked], "PR #3 and #3")).toEqual([]);
  expect(
    issueLinkedPullRequests(
      "APP-AAAAAA",
      [linked],
      "See https://github.com/araketski/t3code/pull/3",
    ).map(({ repository }) => repository),
  ).toEqual(["araketski/t3code"]);
  expect(
    issueLinkedPullRequests(
      "APP-AAAAAA",
      [linked],
      "See https://github.com/other/repo/pull/3/",
    ).map(({ repository }) => repository),
  ).toEqual(["other/repo"]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("keeps every pull request of a single-issue thread regardless of the issue body", () => {
  const linked = {
    ...thread("worker", "implementation", "active"),
    issueCount: 1,
    pullRequests: [pullRequest(20, { title: "Unrelated", headBranch: "fix/unrelated" })],
  };

  expect(
    issueLinkedPullRequests("APP-AAAAAA", [linked], "PR #99").map(({ number }) => number),
  ).toEqual([20]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("hides a pull request that neither names the key nor appears in the issue body", () => {
  const linked = {
    ...thread("worker", "implementation", "active"),
    issueCount: 2,
    pullRequests: [
      pullRequest(30, { title: "Unrelated", headBranch: "fix/unrelated" }),
      pullRequest(31, { title: "Another", headBranch: "fix/another" }),
    ],
  };

  expect(issueLinkedPullRequests("APP-AAAAAA", [linked], "Nothing about them here.")).toEqual([]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("deduplicates pull requests across threads and keeps the fresher snapshot", () => {
  const staleSnapshot = pullRequest(7, {
    title: "Stale title",
    state: "open",
    syncedAt: "2026-12-02T10:00:00.000Z",
    linkedAt: "2026-12-04T10:00:00.000Z",
  });
  const freshSnapshot = pullRequest(7, {
    repository: "Araketski/T3Code",
    title: "Fresh title",
    state: "merged",
    syncedAt: "2026-12-03T10:00:00.000Z",
    linkedAt: "2026-12-01T10:00:00.000Z",
  });
  const nullSnapshot = pullRequest(8, {
    title: null,
    state: null,
    syncedAt: null,
    linkedAt: "2026-12-04T10:00:00.000Z",
  });
  const snapshot = pullRequest(8, {
    title: "Known snapshot",
    state: "closed",
    syncedAt: "2026-12-01T10:00:00.000Z",
    linkedAt: "2026-11-30T10:00:00.000Z",
  });
  const threads = [
    {
      ...thread("first", "implementation", "active"),
      pullRequests: [staleSnapshot, nullSnapshot],
    },
    {
      ...thread("second", "implementation", "active"),
      pullRequests: [freshSnapshot, snapshot],
    },
  ];

  expect(issueLinkedPullRequests("APP-AAAAAA", threads)).toEqual([
    {
      repository: "Araketski/T3Code",
      number: 7,
      title: "Fresh title",
      url: "https://github.com/araketski/t3code/pull/7",
      state: "merged",
      isDraft: false,
      closesIssue: false,
    },
    {
      repository: "araketski/t3code",
      number: 8,
      title: "Known snapshot",
      url: "https://github.com/araketski/t3code/pull/8",
      state: "closed",
      isDraft: false,
      closesIssue: false,
    },
  ]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("defaults a pull request without a snapshot to open and its number title", () => {
  const linked = {
    ...thread("worker", "implementation", "active"),
    pullRequests: [
      pullRequest(9, {
        title: null,
        headBranch: null,
        state: null,
        isDraft: false,
        syncedAt: null,
      }),
    ],
  };

  expect(issueActivity(openIssue, [linked], [], "/work/app").linkedPullRequests).toEqual([
    {
      repository: "araketski/t3code",
      number: 9,
      title: "#9",
      url: "https://github.com/araketski/t3code/pull/9",
      state: "open",
      isDraft: false,
      closesIssue: false,
    },
  ]);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("orders linked pull requests by newest linkedAt and caps the list at 50", () => {
  const linked = {
    ...thread("worker", "implementation", "active"),
    pullRequests: Array.from({ length: 55 }, (_, index) =>
      pullRequest(index + 1, {
        linkedAt: `2026-12-01T10:00:${String(index).padStart(2, "0")}.000Z`,
      }),
    ),
  };
  const result = issueLinkedPullRequests("APP-AAAAAA", [linked]);

  expect(result).toHaveLength(50);
  expect(result.map(({ number }) => number)).toEqual(
    Array.from({ length: 50 }, (_, index) => 55 - index),
  );
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("keeps pull requests with the same repository and number on distinct hosts separate", () => {
  const githubPr = pullRequest(3, {
    key: "github.com/org/repo#3",
    repository: "org/repo",
    url: "https://github.com/org/repo/pull/3",
    title: "GitHub PR 3",
    linkedAt: "2026-12-02T10:00:00.000Z",
  });
  const gitlabMr = pullRequest(3, {
    key: "gitlab.com/org/repo#3",
    repository: "org/repo",
    url: "https://gitlab.com/org/repo/-/merge_requests/3",
    title: "GitLab MR 3",
    linkedAt: "2026-12-01T10:00:00.000Z",
  });
  const result = issueLinkedPullRequests("APP-AAAAAA", [
    { ...thread("worker", "implementation", "active"), pullRequests: [githubPr, gitlabMr] },
  ]);
  expect(result.map(({ title, url }) => ({ title, url }))).toEqual([
    { title: "GitHub PR 3", url: "https://github.com/org/repo/pull/3" },
    { title: "GitLab MR 3", url: "https://gitlab.com/org/repo/-/merge_requests/3" },
  ]);
});
