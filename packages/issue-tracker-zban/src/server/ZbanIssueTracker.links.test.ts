import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { issueUrl } from "@convesoft/zban";
import { ThreadId } from "@t3tools/contracts/baseSchemas";

import type { IssueToolCall, LinkedThreadPullRequest } from "./ZbanThreads.ts";
import {
  commitAll,
  git,
  issueFile,
  makeTestTracker,
  writeText,
  type TestLink,
} from "./ZbanIssueTracker.testkit.ts";

// @mara verifies REQ-ZBAN-ISSUES
it.effect("shows bidirectional links, epic progress, and task progress", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-links-" }),
    );
    const repo = path.join(base, "repo");
    yield* writeText(
      path.join(repo, ".zban", "config.toml"),
      'format_version = 1\nprefix = "app"\n',
    );
    yield* writeText(
      path.join(repo, ".zban", "app-aaaaaa.md"),
      issueFile({
        title: "Track work",
        status: "in-progress",
        type: "epic",
        body: "Epic body.",
      }),
    );
    yield* writeText(
      path.join(repo, ".zban", "app-bbbbbb.md"),
      issueFile({
        title: "Open child",
        status: "in-progress",
        type: "feature",
        parent: "app-aaaaaa",
        blockedBy: ["app-dddddd"],
        related: ["app-eeeeee"],
        discoveredFrom: "app-ffffff",
        body: "Open child body.\n\n- [x] first\n- [ ] second",
      }),
    );
    yield* writeText(
      path.join(repo, ".zban", "archive", "app-cccccc.md"),
      issueFile({
        title: "Closed child",
        status: "done",
        type: "task",
        parent: "app-aaaaaa",
        body: "Closed child body.",
      }),
    );
    yield* writeText(
      path.join(repo, ".zban", "app-dddddd.md"),
      issueFile({ title: "Blocker", type: "task" }),
    );
    yield* writeText(
      path.join(repo, ".zban", "app-eeeeee.md"),
      issueFile({ title: "Related target", type: "task" }),
    );
    yield* writeText(
      path.join(repo, ".zban", "app-ffffff.md"),
      issueFile({ title: "Origin target", type: "task" }),
    );
    git(repo, ["init", "--quiet", "-b", "main"]);
    commitAll(repo, "base");

    const tracker = yield* makeTestTracker(repo, new Map<string, ReadonlyArray<TestLink>>());
    const at = { cwd: repo, host: "zban", scope: repo };
    const link = (key: string) => `[\`${key}\`](<${issueUrl({ directory: repo, key })}>)`;

    const epic = yield* tracker.getIssue({ ...at, key: "APP-AAAAAA" });
    expect(epic.body).toContain("**Children** (1 of 2 closed)");
    expect(epic.body).toContain(`${link("app-bbbbbb")} Open child (\`in-progress\`, 1 of 2 tasks)`);
    expect(epic.body).toContain(`${link("app-cccccc")} Closed child (\`done\`)`);

    const openChild = yield* tracker.getIssue({ ...at, key: "APP-BBBBBB" });
    expect(openChild.body).toContain("**Tasks:** 1 of 2 tasks");
    expect(openChild.body).toContain("**Parent**");
    expect(openChild.body).toContain("**Blocked by**");
    expect(openChild.body).toContain("**Related**");
    expect(openChild.body).toContain("**Discovered from**");
    expect(openChild.body).toContain(`${link("app-aaaaaa")} Track work`);
    expect(openChild.body).toContain(`${link("app-dddddd")} Blocker`);
    expect(openChild.body).toContain(`${link("app-eeeeee")} Related target`);
    expect(openChild.body).toContain(`${link("app-ffffff")} Origin target`);

    const blocker = yield* tracker.getIssue({ ...at, key: "APP-DDDDDD" });
    expect(blocker.body).toContain("**Blocks**");
    expect(blocker.body).toContain(`${link("app-bbbbbb")} Open child`);
    const related = yield* tracker.getIssue({ ...at, key: "APP-EEEEEE" });
    expect(related.body).toContain("**Related**");
    expect(related.body).toContain(`${link("app-bbbbbb")} Open child`);
    const origin = yield* tracker.getIssue({ ...at, key: "APP-FFFFFF" });
    expect(origin.body).toContain("**Discovered**");
    expect(origin.body).toContain(`${link("app-bbbbbb")} Open child`);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
it.effect(
  "shows current copies for linked issues, project-folder reverse links, and no worktree-only children",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-links-worktree-" }),
      );
      const repo = path.join(base, "repo");
      yield* writeText(
        path.join(repo, ".zban", "config.toml"),
        'format_version = 1\nprefix = "app"\n',
      );
      yield* writeText(
        path.join(repo, ".zban", "app-aaaaaa.md"),
        issueFile({
          title: "Epic",
          status: "in-progress",
          type: "epic",
          body: "Epic base body.",
        }),
      );
      yield* writeText(
        path.join(repo, ".zban", "app-bbbbbb.md"),
        issueFile({
          title: "Open child",
          type: "task",
          parent: "app-aaaaaa",
          body: "Child A body.\n\n- [x] first\n- [ ] second",
        }),
      );
      yield* writeText(
        path.join(repo, ".zban", "archive", "app-cccccc.md"),
        issueFile({
          title: "Closed child",
          status: "done",
          type: "task",
          parent: "app-aaaaaa",
          body: "Child B body.",
        }),
      );
      git(repo, ["init", "--quiet", "-b", "main"]);
      commitAll(repo, "base");

      const childWt = path.join(base, "child-wt");
      git(repo, ["worktree", "add", "--quiet", "-b", "child-wt", childWt]);
      yield* fileSystem.remove(path.join(childWt, ".zban", "app-bbbbbb.md"));
      yield* writeText(
        path.join(childWt, ".zban", "archive", "app-bbbbbb.md"),
        issueFile({
          title: "Open child",
          status: "done",
          type: "task",
          parent: "app-aaaaaa",
          body: "Child A body.\n\n- [x] first\n- [x] second",
        }),
      );
      commitAll(childWt, "close child in worktree");

      const epicWt = path.join(base, "epic-wt");
      git(repo, ["worktree", "add", "--quiet", "-b", "epic-wt", epicWt]);
      yield* writeText(
        path.join(epicWt, ".zban", "app-aaaaaa.md"),
        issueFile({
          title: "Epic",
          status: "in-progress",
          type: "epic",
          body: "Epic edited in worktree.",
        }),
      );
      // Unmerged epic and child created only in a worktree must not leak worktree reverse links.
      yield* writeText(
        path.join(epicWt, ".zban", "app-eeeeee.md"),
        issueFile({ title: "Unmerged epic", type: "epic", body: "Unmerged epic body." }),
      );
      yield* writeText(
        path.join(epicWt, ".zban", "app-ffffff.md"),
        issueFile({
          title: "Unmerged child",
          type: "task",
          parent: "app-eeeeee",
          body: "Unmerged child body.",
        }),
      );
      commitAll(epicWt, "edit epic and add unmerged epic");

      yield* writeText(
        path.join(repo, ".zban", "app-dddddd.md"),
        issueFile({
          title: "Third child",
          type: "task",
          parent: "app-aaaaaa",
          body: "Child C body.",
        }),
      );
      commitAll(repo, "add third child on main");

      const links = new Map<string, ReadonlyArray<TestLink>>([
        ["app-aaaaaa", [{ worktreePath: epicWt, run: "active" }]],
        ["app-bbbbbb", [{ worktreePath: childWt, run: "active" }]],
        ["app-eeeeee", [{ worktreePath: epicWt, run: "active" }]],
        ["app-ffffff", [{ worktreePath: epicWt, run: "active" }]],
      ]);
      const tracker = yield* makeTestTracker(repo, links);
      const at = { cwd: repo, host: "zban", scope: repo };
      const link = (key: string) => `[\`${key}\`](<${issueUrl({ directory: repo, key })}>)`;

      const epic = yield* tracker.getIssue({ ...at, key: "APP-AAAAAA" });
      expect(epic.body).toContain("Epic edited in worktree.");
      expect(epic.body).toContain("**Children** (2 of 3 closed)");
      for (const key of ["app-bbbbbb", "app-cccccc", "app-dddddd"]) {
        expect(epic.body).toContain(link(key));
      }
      expect(epic.body).toContain("Third child");

      const child = yield* tracker.getIssue({ ...at, key: "APP-BBBBBB" });
      expect(child.state).toMatchObject({ category: "closed", name: "done" });
      expect(child.body).toContain("**Tasks:** 2 of 2 tasks");
      const childRow = epic.body.split("\n").find((line) => line.includes(link("app-bbbbbb")));
      expect(childRow).toContain("(`done`, 2 of 2 tasks)");

      const unmergedEpic = yield* tracker.getIssue({ ...at, key: "APP-EEEEEE" });
      expect(unmergedEpic.body).not.toContain("**Children**");
      expect(unmergedEpic.body).not.toContain("app-ffffff");
      const unmergedChild = yield* tracker.getIssue({ ...at, key: "APP-FFFFFF" });
      expect(unmergedChild.body).toContain("**Parent**");
      expect(unmergedChild.body).toContain(`${link("app-eeeeee")} Unmerged epic`);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
it.effect("offers label candidates, filters by worktree labels, and keeps writes read-only", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-candidates-" }),
    );
    const repo = path.join(base, "repo");
    yield* writeText(
      path.join(repo, ".zban", "config.toml"),
      'format_version = 1\nprefix = "app"\n',
    );
    yield* writeText(
      path.join(repo, ".zban", "app-aaaaaa.md"),
      issueFile({
        title: "Epic issue",
        status: "in-progress",
        type: "epic",
        priority: "high",
        tags: ["zebra"],
      }),
    );
    yield* writeText(
      path.join(repo, ".zban", "app-bbbbbb.md"),
      issueFile({
        title: "Bug issue",
        type: "bug",
        priority: "high",
        tags: ["ui"],
      }),
    );
    yield* writeText(
      path.join(repo, ".zban", "app-cccccc.md"),
      issueFile({
        title: "Feature issue",
        type: "feature",
      }),
    );
    git(repo, ["init", "--quiet", "-b", "main"]);
    commitAll(repo, "base");

    const worktree = path.join(base, "worktree");
    git(repo, ["worktree", "add", "--quiet", "-b", "feature", worktree]);
    yield* writeText(
      path.join(worktree, ".zban", "app-bbbbbb.md"),
      issueFile({
        title: "Bug issue",
        type: "bug",
        priority: "high",
        tags: ["ui", "alpha"],
      }),
    );
    commitAll(worktree, "add alpha tag");

    const tracker = yield* makeTestTracker(
      repo,
      new Map([["app-bbbbbb", [{ worktreePath: worktree, run: "active" }]]]),
    );
    const at = { cwd: repo, host: "zban", scope: repo };

    expect(tracker.capabilities).toEqual({
      create: false,
      edit: false,
      comment: false,
      labels: true,
      assignees: false,
      reactions: false,
      templates: false,
      linkedPullRequests: true,
      events: false,
      search: true,
    });
    expect(tracker.update).toBeUndefined();

    const bug = yield* tracker.getIssue({ ...at, key: "APP-BBBBBB" });
    expect(bug.viewerPermissions.labels).toBe(false);

    const candidates = yield* tracker.listCandidates!({ ...at });
    expect(candidates).toEqual({
      labels: ["alpha", "bug", "epic", "feature", "high", "ui", "zebra"].map((name) => ({
        name,
        color: null,
        description: null,
      })),
      assignees: [],
      truncated: false,
    });

    const list = (labels: ReadonlyArray<string>) =>
      tracker.listIssues({
        ...at,
        involvement: "all",
        state: "all",
        limit: 50,
        sort: "updated",
        labels,
      });
    const epics = yield* list(["epic"]);
    expect(epics.items.map(({ displayKey }) => displayKey)).toEqual(["app-aaaaaa"]);
    const tagged = yield* list(["alpha"]);
    expect(tagged.items.map(({ displayKey }) => displayKey)).toEqual(["app-bbbbbb"]);

    const other = path.join(base, "not-a-project");
    const denied = yield* Effect.flip(
      tracker.listCandidates!({ cwd: repo, host: "zban", scope: other }),
    );
    expect(denied).toMatchObject({
      reason: "failed",
      detail: expect.stringContaining(`${other} is not a T3 project`),
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// @mara verifies REQ-ZBAN-ACTIVITY
it.effect("shows recorded MCP calls in activity without altering file-backed fields", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-activity-calls-" }),
    );
    const repo = path.join(base, "repo");
    yield* writeText(
      path.join(repo, ".zban", "config.toml"),
      'format_version = 1\nprefix = "app"\n',
    );
    yield* writeText(
      path.join(repo, ".zban", "app-aaaaaa.md"),
      issueFile({
        title: "File title wins",
        status: "todo",
        body: "Original body.\n\n- [ ] Task one",
      }),
    );
    git(repo, ["init", "-q"]);
    commitAll(repo, "initial");

    const emptyChanges = {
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
    const leadId = ThreadId.make("app-aaaaaa-0");
    const calls = new Map<string, ReadonlyArray<IssueToolCall>>([
      [
        "app-aaaaaa",
        [
          {
            id: "call-1",
            threadId: leadId,
            model: "claude-opus-5-6",
            at: "2026-12-01T10:01:00.000Z",
            action: "create",
            changes: { ...emptyChanges, title: "Ignored create title" },
            outputClosedAt: null,
          },
          {
            id: "call-2",
            threadId: leadId,
            model: "gpt-6.3-astra",
            at: "2026-12-01T10:05:00.000Z",
            action: "update",
            changes: {
              ...emptyChanges,
              title: "Stale call title",
              status: "done",
              replaceOld: ["- [ ] Task one"],
              replaceNew: ["- [x] Task one"],
            },
            outputClosedAt: "2026-12-01T10:05:00Z",
          },
        ],
      ],
    ]);
    const links = new Map<string, ReadonlyArray<TestLink>>([
      ["app-aaaaaa", [{ worktreePath: null, role: null, run: "active", model: "claude-opus-5-6" }]],
    ]);
    const tracker = yield* makeTestTracker(repo, links, "", calls);
    const detail = yield* tracker.getIssue({
      cwd: repo,
      host: "zban",
      scope: repo,
      key: "app-aaaaaa",
    });

    // File still governs title, status, task count, and assignees.
    expect(detail.title).toBe("File title wins");
    expect(detail.state).toMatchObject({ name: "todo", category: "open" });
    expect(detail.body).toContain("**Tasks:** 0 of 1 task");
    expect(detail.assignees.map(({ login }) => login)).toEqual(["Claude Opus 5.6"]);

    // Activity shows the recorded calls and prunes the redundant plain link entry.
    expect(
      detail.comments.map(({ id, author, body }) => ({ id, author: author?.login, body })),
    ).toEqual([
      {
        id: "call:call-1",
        author: "Claude Opus 5.6",
        body: "Created in <t3-thread://v1/app-aaaaaa-0>",
      },
      {
        id: "call:call-2",
        author: "GPT-6.3-Astra",
        body: 'Ticked 1 task, renamed to "Stale call title", moved to done in <t3-thread://v1/app-aaaaaa-0>\n\n- Task one',
      },
    ]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
it.effect(
  "orders issues by git and uncommitted update time and pages without repeats or skips",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-update-times-" }),
      );
      const repo = path.join(base, "repo");
      yield* writeText(
        path.join(repo, ".zban", "config.toml"),
        'format_version = 1\nprefix = "app"\n',
      );
      const withCreated = (title: string, createdAt: string) =>
        issueFile({ title }).replace(
          "created_at: 2026-12-01T10:00:00Z",
          `created_at: ${createdAt}`,
        );
      yield* writeText(
        path.join(repo, ".zban", "app-aaaaaa.md"),
        withCreated("Issue A", "2026-11-01T10:00:00Z"),
      );
      yield* writeText(
        path.join(repo, ".zban", "app-bbbbbb.md"),
        withCreated("Issue B", "2026-11-02T10:00:00Z"),
      );
      yield* writeText(
        path.join(repo, ".zban", "app-cccccc.md"),
        withCreated("Issue C", "2026-11-03T10:00:00Z"),
      );
      git(repo, ["init", "--quiet", "-b", "main"]);
      commitAll(repo, "base", {
        GIT_AUTHOR_DATE: "2026-12-01T10:00:00Z",
        GIT_COMMITTER_DATE: "2026-12-01T10:00:00Z",
      });
      yield* writeText(
        path.join(repo, ".zban", "app-aaaaaa.md"),
        withCreated("Issue A edited", "2026-11-01T10:00:00Z"),
      );
      commitAll(repo, "edit a", {
        GIT_AUTHOR_DATE: "2026-12-02T10:00:00Z",
        GIT_COMMITTER_DATE: "2026-12-02T10:00:00Z",
      });

      const touch = (iso: string) => DateTime.toDateUtc(DateTime.makeUnsafe(iso));
      const farFuture = touch("2027-01-01T00:00:00Z");
      yield* fileSystem.utimes(path.join(repo, ".zban", "app-cccccc.md"), farFuture, farFuture);

      const worktree = path.join(base, "worktree");
      git(repo, ["worktree", "add", "--quiet", "-b", "feature", worktree]);
      yield* writeText(
        path.join(worktree, ".zban", "app-bbbbbb.md"),
        withCreated("Issue B edited", "2026-11-02T10:00:00Z"),
      );
      const uncommitted = touch("2026-12-03T10:00:00Z");
      yield* fileSystem.utimes(
        path.join(worktree, ".zban", "app-bbbbbb.md"),
        uncommitted,
        uncommitted,
      );

      const tracker = yield* makeTestTracker(
        repo,
        new Map([["app-bbbbbb", [{ worktreePath: worktree, run: "active" }]]]),
      );
      const at = { cwd: repo, host: "zban", scope: repo };
      const page = (cursor?: string) =>
        tracker.listIssues({
          ...at,
          involvement: "all",
          state: "all",
          limit: 1,
          sort: "updated",
          cursor,
        });
      const first = yield* page();
      const second = yield* page(first.nextCursor!);
      const third = yield* page(second.nextCursor!);
      expect([...first.items, ...second.items, ...third.items].map(({ key }) => key)).toEqual([
        "APP-BBBBBB",
        "APP-AAAAAA",
        "APP-CCCCCC",
      ]);
      expect(third.nextCursor).toBeNull();

      const expectedUpdatedAt = {
        "APP-AAAAAA": "2026-12-02T10:00:00.000Z",
        "APP-BBBBBB": "2026-12-03T10:00:00.000Z",
        "APP-CCCCCC": "2026-12-01T10:00:00.000Z",
      } as const;
      const summaries = yield* tracker.getIssueSummaries!({
        ...at,
        keys: Object.keys(expectedUpdatedAt),
      });
      expect(Object.fromEntries(summaries.map(({ key, updatedAt }) => [key, updatedAt]))).toEqual(
        expectedUpdatedAt,
      );
      for (const [key, updatedAt] of Object.entries(expectedUpdatedAt)) {
        const detail = yield* tracker.getIssue({ ...at, key });
        expect(detail.updatedAt).toBe(updatedAt);
      }

      const createdFirst = yield* tracker.listIssues({
        ...at,
        involvement: "all",
        state: "all",
        limit: 2,
        sort: "created",
      });
      const createdSecond = yield* tracker.listIssues({
        ...at,
        involvement: "all",
        state: "all",
        limit: 2,
        sort: "created",
        cursor: createdFirst.nextCursor!,
      });
      expect(createdFirst.items.map(({ displayKey }) => displayKey)).toEqual([
        "app-cccccc",
        "app-bbbbbb",
      ]);
      expect(createdSecond.items.map(({ displayKey }) => displayKey)).toEqual(["app-aaaaaa"]);
      expect(createdSecond.nextCursor).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// @mara verifies REQ-ZBAN-ACTIVITY
it.effect(
  "shows linked pull requests with closesIssue false and disambiguates multi-issue threads",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-pull-requests-" }),
      );
      const repo = path.join(base, "repo");
      yield* writeText(
        path.join(repo, ".zban", "config.toml"),
        'format_version = 1\nprefix = "app"\n',
      );
      yield* writeText(
        path.join(repo, ".zban", "app-aaaaaa.md"),
        issueFile({ title: "Issue with PRs" }),
      );
      git(repo, ["init", "--quiet", "-b", "main"]);
      commitAll(repo, "base");

      const pullRequest = (
        number: number,
        title: string,
        headBranch: string,
        state: "open" | "closed" | "merged",
        linkedAt: string,
      ): LinkedThreadPullRequest => ({
        key: `github.com/araketski/t3code#${number}`,
        repository: "araketski/t3code",
        number,
        url: `https://github.com/araketski/t3code/pull/${number}`,
        title,
        headBranch,
        state,
        isDraft: false,
        linkedAt,
        syncedAt: linkedAt,
      });
      const singleIssue = pullRequest(
        11,
        "Open single-issue PR",
        "fix/open-pr",
        "open",
        "2026-12-01T10:00:00.000Z",
      );
      const unrelated = pullRequest(
        12,
        "feat: other work",
        "feat/other-work",
        "open",
        "2026-12-02T10:00:00.000Z",
      );
      const matching = pullRequest(
        13,
        "Multi-issue PR",
        "feat/app-aaaaaa-prs",
        "merged",
        "2026-12-03T10:00:00.000Z",
      );
      const links = new Map<string, ReadonlyArray<TestLink>>([
        [
          "app-aaaaaa",
          [
            { worktreePath: null, run: "active", issueCount: 1, pullRequests: [singleIssue] },
            {
              worktreePath: null,
              run: "completed",
              issueCount: 2,
              pullRequests: [unrelated, matching],
            },
          ],
        ],
      ]);
      const tracker = yield* makeTestTracker(repo, links);
      const detail = yield* tracker.getIssue({
        cwd: repo,
        host: "zban",
        scope: repo,
        key: "APP-AAAAAA",
      });
      expect(detail.linkedPullRequests).toEqual([
        {
          repository: "araketski/t3code",
          number: 13,
          title: "Multi-issue PR",
          url: "https://github.com/araketski/t3code/pull/13",
          state: "merged",
          isDraft: false,
          closesIssue: false,
        },
        {
          repository: "araketski/t3code",
          number: 11,
          title: "Open single-issue PR",
          url: "https://github.com/araketski/t3code/pull/11",
          state: "open",
          isDraft: false,
          closesIssue: false,
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
