import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import {
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { IssueTrackerKind, type ThreadIssueLink } from "@t3tools/contracts/issue";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as ZbanThreads from "@t3tools/issue-tracker-zban/server/ZbanThreads";
import { ZBAN_KIND } from "@t3tools/issue-tracker-zban/shared/zban";

import {
  makeMessage,
  makeNode,
  makeRun,
  makeThread,
  makeTurnItem,
  messageUpdatedEvent,
  nodeUpdatedEvent,
  runEvent,
  TEST_PROVIDER_INSTANCE_ID,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import { taskPrompt } from "../mcp/delegatedTaskModes.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ZbanThreadsLive from "./ZbanThreadsLive.ts";

const layerTest = Layer.merge(ZbanThreadsLive.layer, ProjectionStore.layer).pipe(
  Layer.provide(NodeCrypto.layerDigest),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

// @mara verifies REQ-ZBAN-ACTIVITY
it.effect("tells what each linked thread was asked to do, how it stands and which model ran", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const { linkedTo } = yield* ZbanThreads.ZbanThreads;
    const now = DateTime.makeUnsafe("2026-12-01T00:00:00.000Z");
    const link: ThreadIssueLink = {
      tracker: ZBAN_KIND,
      host: "zban",
      scope: "/work/app",
      key: "APP-K3X9MQ",
      projectId: ProjectId.make("project-1"),
      url: "zban:///work/app/app-k3x9mq",
      source: "agent",
      linkedAt: "2026-12-01T00:00:00.000Z",
      displayKey: "app-k3x9mq",
      title: "An issue",
    };
    const lead = ThreadId.make("lead");
    const addThread = (
      name: string,
      relationshipToParent: "subagent" | "fork" | null,
      runs: ReadonlyArray<Partial<OrchestrationV2Run>>,
      overrides: Partial<OrchestrationV2AppThread> = {},
    ) =>
      Effect.gen(function* () {
        const id = ThreadId.make(name);
        yield* store.apply(
          threadCreatedEvent(
            `event:${name}`,
            makeThread(id, now, {
              issues: [link],
              lineage: {
                parentThreadId: relationshipToParent === null ? null : lead,
                relationshipToParent,
                rootThreadId: lead,
              },
              ...overrides,
            }),
          ),
        );
        for (const [index, run] of runs.entries())
          yield* store.apply(
            runEvent(
              `event:${name}:${index}`,
              "run.created",
              makeRun(id, RunId.make(`${name}:${index}`), now, { ordinal: index + 1, ...run }),
            ),
          );
      });
    const say = (thread: string, id: string, text: string, at = now) =>
      store.apply(
        messageUpdatedEvent(
          `event:message:${id}`,
          makeMessage(ThreadId.make(thread), MessageId.make(id), at, {
            role: "user",
            createdBy: "agent",
            text,
            createdAt: at,
          }),
        ),
      );

    // A held message starts nothing until the user sends it.
    yield* addThread("lead", null, [{}, { status: "queued", queueHeld: true }]);
    // A follow-up cancelled before it started leaves the run before it working.
    yield* addThread(
      "worker",
      "subagent",
      [{ status: "running" }, { status: "cancelled", startedAt: null, completedAt: now }],
      {
        modelSelection: { instanceId: TEST_PROVIDER_INSTANCE_ID, model: "picked-for-later" },
        worktreePath: "/work/app/.t3/worktrees/worker",
      },
    );
    // A follow-up on another model names that model from the moment it starts.
    yield* addThread("reviewer", "subagent", [
      {},
      {
        status: "starting",
        modelSelection: { instanceId: TEST_PROVIDER_INSTANCE_ID, model: "switched-to" },
      },
    ]);
    yield* addThread("tester", "subagent", [{ status: "failed" }], { archivedAt: now });
    yield* addThread("fork", "fork", [{ status: "interrupted" }]);
    yield* addThread("native", "subagent", [], { creationSource: "provider" });
    yield* store.apply(
      nodeUpdatedEvent(
        "event:native:root",
        makeNode(ThreadId.make("native"), NodeId.make("native-root"), now, { kind: "root_turn" }),
      ),
    );
    yield* addThread("elsewhere", null, [], { issues: [{ ...link, scope: "/work/other" }] });
    yield* say("worker", "1", taskPrompt({ role: "implementation", task: "Do it" }));
    yield* say("reviewer", "2", taskPrompt({ role: "review", task: "Compare worker with fork" }));
    yield* say("tester", "3", taskPrompt({ role: "test", task: "Test it" }));
    // Only the first message says what a thread was made for.
    const later = DateTime.add(now, { minutes: 1 });
    yield* say("worker", "0", taskPrompt({ role: "review", task: "Now review" }), later);

    const issue = { scope: "/work/app", key: "app-k3x9mq" };
    const threads = yield* linkedTo(issue);
    expect(threads.map(({ id, role, run }) => [id, role, run]).sort()).toEqual([
      ["fork", null, "stopped"],
      ["lead", null, "completed"],
      ["native", null, "active"],
      ["reviewer", "review", "active"],
      ["tester", "test", "failed"],
      ["worker", "implementation", "active"],
    ]);
    expect(threads.find(({ id }) => id === "worker")).toMatchObject({
      model: "gpt-5.4",
      linkedAt: link.linkedAt,
    });

    expect(threads.find(({ id }) => id === "reviewer")?.model).toBe("switched-to");
    expect(threads.find(({ id }) => id === "worker")?.worktreePath).toBe(
      "/work/app/.t3/worktrees/worker",
    );
    expect(threads.find(({ id }) => id === "lead")?.worktreePath).toBeNull();

    const sql = yield* SqlClient.SqlClient;
    yield* sql`DROP TABLE orchestration_v2_projection_messages`;
    expect(yield* linkedTo(issue)).toEqual([]);
  }).pipe(Effect.provide(layerTest)),
);

// @mara verifies REQ-ZBAN-ACTIVITY
it.effect("exposes linked thread pull requests and issue counts", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const { linkedTo } = yield* ZbanThreads.ZbanThreads;
    const now = DateTime.makeUnsafe("2026-12-01T00:00:00.000Z");
    const link: ThreadIssueLink = {
      tracker: ZBAN_KIND,
      host: "zban",
      scope: "/work/app",
      key: "APP-K3X9MQ",
      projectId: ProjectId.make("project-1"),
      url: "zban:///work/app/app-k3x9mq",
      source: "agent",
      linkedAt: "2026-12-01T00:00:00.000Z",
      displayKey: "app-k3x9mq",
      title: "An issue",
    };
    const otherLink: ThreadIssueLink = {
      ...link,
      key: "APP-OTHER1",
      url: "zban:///work/app/app-other1",
      displayKey: "app-other1",
      title: "Another issue",
    };
    yield* store.apply(
      threadCreatedEvent(
        "event:one",
        makeThread(ThreadId.make("one"), now, {
          issues: [link],
          pullRequests: [
            {
              host: "github.com",
              repository: "araketski/t3code",
              number: 12,
              url: "https://github.com/araketski/t3code/pull/12",
              source: "manual",
              linkedAt: "2026-12-01T00:00:00.000Z",
              snapshot: {
                state: "merged",
                title: "Ship linked pull requests",
                headBranch: "feat/linked-prs",
                baseBranch: "main",
                isDraft: false,
                updatedAt: "2026-12-01T00:00:00.000Z",
                syncedAt: "2026-12-01T00:05:00.000Z",
              },
              stack: null,
            },
            {
              host: "github.com",
              repository: "araketski/t3code",
              number: 13,
              url: "https://github.com/araketski/t3code/pull/13",
              source: "agent",
              linkedAt: "2026-12-01T00:00:00.000Z",
              snapshot: null,
              stack: null,
            },
            {
              host: "github.com",
              repository: "araketski/t3code",
              number: 14,
              url: "https://github.com/araketski/t3code/pull/14",
              source: "stack-dismissed",
              linkedAt: "2026-12-01T00:00:00.000Z",
              snapshot: {
                state: "closed",
                title: "Dismissed pull request",
                headBranch: "feat/dismissed",
                baseBranch: "main",
                isDraft: false,
                updatedAt: "2026-12-01T00:00:00.000Z",
                syncedAt: "2026-12-01T00:05:00.000Z",
              },
              stack: null,
            },
          ],
        }),
      ),
    );
    yield* store.apply(
      threadCreatedEvent(
        "event:two",
        makeThread(ThreadId.make("two"), now, {
          issues: [link, otherLink],
          pullRequests: [
            {
              host: "github.com",
              repository: "araketski/t3code",
              number: 20,
              url: "https://github.com/araketski/t3code/pull/20",
              source: "created",
              linkedAt: "2026-12-01T00:00:00.000Z",
              snapshot: {
                state: "open",
                title: "Draft linked pull request",
                headBranch: "feat/draft",
                baseBranch: "main",
                isDraft: true,
                updatedAt: "2026-12-01T00:00:00.000Z",
                syncedAt: "2026-12-01T00:06:00.000Z",
              },
              stack: null,
            },
            {
              host: "gitlab.com",
              repository: "araketski/t3code",
              number: 20,
              url: "https://gitlab.com/araketski/t3code/-/merge_requests/20",
              source: "agent",
              linkedAt: "2026-12-01T00:01:00.000Z",
              snapshot: {
                state: "open",
                title: "GitLab mirror MR",
                headBranch: "feat/gitlab-draft",
                baseBranch: "main",
                isDraft: false,
                updatedAt: "2026-12-01T00:01:00.000Z",
                syncedAt: "2026-12-01T00:07:00.000Z",
              },
              stack: null,
            },
          ],
        }),
      ),
    );

    const threads = yield* linkedTo({ scope: "/work/app", key: "app-k3x9mq" });
    const one = threads.find(({ id }) => id === "one");
    expect(one?.issueCount).toBe(1);
    expect(one?.pullRequests).toEqual([
      {
        key: "github.com/araketski/t3code#12",
        repository: "araketski/t3code",
        number: 12,
        url: "https://github.com/araketski/t3code/pull/12",
        title: "Ship linked pull requests",
        headBranch: "feat/linked-prs",
        state: "merged",
        isDraft: false,
        linkedAt: "2026-12-01T00:00:00.000Z",
        syncedAt: "2026-12-01T00:05:00.000Z",
      },
      {
        key: "github.com/araketski/t3code#13",
        repository: "araketski/t3code",
        number: 13,
        url: "https://github.com/araketski/t3code/pull/13",
        title: null,
        headBranch: null,
        state: null,
        isDraft: false,
        linkedAt: "2026-12-01T00:00:00.000Z",
        syncedAt: null,
      },
    ]);

    const two = threads.find(({ id }) => id === "two");
    expect(two?.issueCount).toBe(2);
    expect(two?.pullRequests).toEqual([
      {
        key: "github.com/araketski/t3code#20",
        repository: "araketski/t3code",
        number: 20,
        url: "https://github.com/araketski/t3code/pull/20",
        title: "Draft linked pull request",
        headBranch: "feat/draft",
        state: "open",
        isDraft: true,
        linkedAt: "2026-12-01T00:00:00.000Z",
        syncedAt: "2026-12-01T00:06:00.000Z",
      },
      {
        key: "gitlab.com/araketski/t3code#20",
        repository: "araketski/t3code",
        number: 20,
        url: "https://gitlab.com/araketski/t3code/-/merge_requests/20",
        title: "GitLab mirror MR",
        headBranch: "feat/gitlab-draft",
        state: "open",
        isDraft: false,
        linkedAt: "2026-12-01T00:01:00.000Z",
        syncedAt: "2026-12-01T00:07:00.000Z",
      },
    ]);
  }).pipe(Effect.provide(layerTest)),
);

// @mara verifies REQ-ZBAN-ISSUES
it.effect("lists distinct linked thread worktree paths by lowercase issue key", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const { linkedWorktrees } = yield* ZbanThreads.ZbanThreads;
    const now = DateTime.makeUnsafe("2026-12-01T00:00:00.000Z");
    const link: ThreadIssueLink = {
      tracker: ZBAN_KIND,
      host: "zban",
      scope: "/work/app",
      key: "APP-K3X9MQ",
      projectId: ProjectId.make("project-1"),
      url: "zban:///work/app/app-k3x9mq",
      source: "agent",
      linkedAt: "2026-12-01T00:00:00.000Z",
      displayKey: "app-k3x9mq",
      title: "An issue",
    };
    const addThread = (name: string, overrides: Partial<OrchestrationV2AppThread> = {}) => {
      const id = ThreadId.make(name);
      return store.apply(
        threadCreatedEvent(
          `event:${name}`,
          makeThread(id, now, {
            issues: [link],
            worktreePath: `/work/app/.t3/worktrees/${name}`,
            ...overrides,
          }),
        ),
      );
    };

    yield* addThread("shared");
    yield* addThread("shared-again", {
      worktreePath: "/work/app/.t3/worktrees/shared",
      issues: [{ ...link, key: "app-k3x9mq", scope: "/WORK/APP" }],
    });
    yield* addThread("own");
    yield* addThread("archived", { archivedAt: now });
    yield* addThread("other-issue", {
      issues: [{ ...link, key: "APP-ZZ9999" }],
    });
    yield* addThread("no-worktree", { worktreePath: null });
    yield* addThread("root-only-issue", {
      worktreePath: null,
      issues: [{ ...link, key: "APP-ROOT01" }],
    });
    yield* addThread("deleted", { deletedAt: now });
    yield* addThread("side-chat", {
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: ThreadId.make("side-chat"),
        sideChat: true,
      },
    });
    yield* addThread("other-scope", { issues: [{ ...link, scope: "/work/other" }] });
    yield* addThread("other-tracker", {
      issues: [{ ...link, tracker: IssueTrackerKind.make("linear") }],
    });
    yield* addThread("no-issue", { issues: [] });

    const all = yield* linkedWorktrees({ scope: "/work/app" });
    expect([...all.keys()].sort()).toEqual(["app-k3x9mq", "app-root01", "app-zz9999"]);
    expect([...(all.get("app-k3x9mq") ?? [])].sort()).toEqual([
      "/work/app/.t3/worktrees/archived",
      "/work/app/.t3/worktrees/own",
      "/work/app/.t3/worktrees/shared",
    ]);
    expect(all.get("app-root01")).toEqual([]);
    expect(all.get("app-zz9999")).toEqual(["/work/app/.t3/worktrees/other-issue"]);

    const filtered = yield* linkedWorktrees({
      scope: "/work/app",
      keys: [" APP-ZZ9999 "],
    });
    expect([...filtered]).toEqual([["app-zz9999", ["/work/app/.t3/worktrees/other-issue"]]]);
    expect((yield* linkedWorktrees({ scope: "/work/app", keys: [] })).size).toBe(0);

    const sql = yield* SqlClient.SqlClient;
    yield* sql`DROP TABLE orchestration_v2_projection_threads`;
    expect((yield* linkedWorktrees({ scope: "/work/app" })).size).toBe(0);
    expect((yield* linkedWorktrees({ scope: "/work/app", keys: ["app-k3x9mq"] })).size).toBe(0);
    expect((yield* linkedWorktrees({ scope: "/work/app", keys: [] })).size).toBe(0);
  }).pipe(Effect.provide(layerTest)),
);

// @mara verifies REQ-ZBAN-ACTIVITY
it.effect(
  "reads stored zban issue calls oldest first and ignores other issues and failed calls",
  () =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const { issueCalls } = yield* ZbanThreads.ZbanThreads;
      const now = DateTime.makeUnsafe("2026-12-01T00:00:00.000Z");
      const at = (time: string) => DateTime.makeUnsafe(time);
      const addThread = (name: string, runs: ReadonlyArray<Partial<OrchestrationV2Run>>) =>
        Effect.gen(function* () {
          const id = ThreadId.make(name);
          yield* store.apply(threadCreatedEvent(`event:${name}`, makeThread(id, now)));
          for (const [index, run] of runs.entries()) {
            yield* store.apply(
              runEvent(
                `event:${name}:run:${index}`,
                "run.created",
                makeRun(id, RunId.make(`${name}:${index}`), now, { ordinal: index + 1, ...run }),
              ),
            );
          }
          return id;
        });
      const record = (
        threadId: ThreadId,
        runId: RunId,
        itemId: string,
        fields: {
          readonly toolName: string;
          readonly toolSource?: OrchestrationV2TurnItem["toolSource"];
          readonly input: unknown;
          readonly output?: unknown;
          readonly status?: "completed" | "failed";
          readonly completedAt: DateTime.Utc;
          readonly ordinal: number;
        },
      ) =>
        store.apply(
          turnItemUpdatedEvent(
            `event:item:${itemId}`,
            makeTurnItem(threadId, TurnItemId.make(itemId), now, {
              type: "dynamic_tool",
              runId,
              toolName: fields.toolName,
              ...(fields.toolSource === undefined ? {} : { toolSource: fields.toolSource }),
              input: fields.input,
              output: fields.output,
              status: fields.status ?? "completed",
              completedAt: fields.completedAt,
              updatedAt: fields.completedAt,
              ordinal: fields.ordinal,
            }),
          ),
        );

      const lead = yield* addThread("lead", [
        { modelSelection: { instanceId: TEST_PROVIDER_INSTANCE_ID, model: "claude-opus-5-6" } },
        { modelSelection: { instanceId: TEST_PROVIDER_INSTANCE_ID, model: "gpt-6.3-astra" } },
      ]);
      const worker = yield* addThread("worker", [
        { modelSelection: { instanceId: TEST_PROVIDER_INSTANCE_ID, model: "gemini-4-neon" } },
      ]);
      const elsewhere = yield* addThread("elsewhere", [
        { modelSelection: { instanceId: TEST_PROVIDER_INSTANCE_ID, model: "claude-opus-5-6" } },
      ]);

      yield* record(lead, RunId.make("lead:0"), "create-call", {
        toolName: "mcp__zban__create_issue",
        toolSource: { key: "mcp:zban", name: "zban", kind: "integration" },
        input: { title: "An issue", type: "feature", body: "First body" },
        output: {
          structuredContent: { id: "app-k3x9mq", title: "An issue" },
          content: "Created app-k3x9mq",
        },
        completedAt: at("2026-12-01T00:01:00.000Z"),
        ordinal: 1,
      });
      yield* record(lead, RunId.make("lead:1"), "update-call", {
        toolName: "zban.update_issue",
        input: {
          id: "app-k3x9mq",
          status: "in-progress",
          replace_old: ["- [ ] Ship it"],
          replace_new: ["- [x] Ship it"],
        },
        output: { id: "app-k3x9mq" },
        completedAt: at("2026-12-01T00:02:00.000Z"),
        ordinal: 2,
      });
      yield* record(worker, RunId.make("worker:0"), "opencode-call", {
        toolName: "t3u-1a2b3c4d-zban_update_issue",
        input: { id: "app-k3x9mq", priority: "high" },
        output: { id: "app-k3x9mq" },
        completedAt: at("2026-12-01T00:03:30.000Z"),
        ordinal: 1,
      });
      yield* record(worker, RunId.make("worker:0"), "opencode-linear-call", {
        toolName: "t3u-1a2b3c4d-linear_update_issue",
        input: { id: "app-k3x9mq", priority: "low" },
        output: { id: "app-k3x9mq" },
        completedAt: at("2026-12-01T00:03:45.000Z"),
        ordinal: 2,
      });
      yield* record(worker, RunId.make("worker:0"), "close-call", {
        toolName: "zban.update_issue",
        input: { id: "app-k3x9mq", status: "done" },
        output: '{"id":"app-k3x9mq","closed_at":"2026-12-01T00:05:00Z"}',
        completedAt: at("2026-12-01T00:05:00.000Z"),
        ordinal: 3,
      });

      yield* record(lead, RunId.make("lead:0"), "failed-call", {
        toolName: "mcp__zban__update_issue",
        toolSource: { key: "mcp:zban", name: "zban", kind: "integration" },
        input: { id: "app-k3x9mq", status: "done" },
        output: "Error: not allowed",
        status: "failed",
        completedAt: at("2026-12-01T00:03:00.000Z"),
        ordinal: 3,
      });
      yield* record(lead, RunId.make("lead:1"), "linear-call", {
        toolName: "linear.update_issue",
        input: { id: "app-k3x9mq", status: "done" },
        output: { id: "app-k3x9mq" },
        completedAt: at("2026-12-01T00:03:00.000Z"),
        ordinal: 4,
      });
      yield* record(lead, RunId.make("lead:1"), "other-issue-call", {
        toolName: "zban.update_issue",
        input: { id: "app-other1", body: "Follows app-k3x9mq", add_blocked_by: ["app-k3x9mq"] },
        output: { id: "app-other1" },
        completedAt: at("2026-12-01T00:04:00.000Z"),
        ordinal: 5,
      });
      yield* record(elsewhere, RunId.make("elsewhere:0"), "unlinked-thread-call", {
        toolName: "mcp__zban__create_issue",
        toolSource: { key: "mcp:zban", name: "zban", kind: "integration" },
        input: { title: "An issue" },
        output: { structuredContent: { id: "app-k3x9mq" } },
        completedAt: at("2026-12-01T00:04:00.000Z"),
        ordinal: 1,
      });

      const calls = yield* issueCalls({ threadIds: [lead, worker], key: "app-k3x9mq" });
      expect(
        calls.map(({ id, threadId, model, action, at: callAt, outputClosedAt }) => ({
          id,
          threadId,
          model,
          action,
          at: callAt,
          outputClosedAt,
        })),
      ).toEqual([
        {
          id: "create-call",
          threadId: lead,
          model: "claude-opus-5-6",
          action: "create",
          at: "2026-12-01T00:01:00.000Z",
          outputClosedAt: null,
        },
        {
          id: "update-call",
          threadId: lead,
          model: "gpt-6.3-astra",
          action: "update",
          at: "2026-12-01T00:02:00.000Z",
          outputClosedAt: null,
        },
        {
          id: "opencode-call",
          threadId: worker,
          model: "gemini-4-neon",
          action: "update",
          at: "2026-12-01T00:03:30.000Z",
          outputClosedAt: null,
        },
        {
          id: "close-call",
          threadId: worker,
          model: "gemini-4-neon",
          action: "update",
          at: "2026-12-01T00:05:00.000Z",
          outputClosedAt: "2026-12-01T00:05:00Z",
        },
      ]);
      expect(calls[0]?.changes).toMatchObject({
        title: "An issue",
        type: "feature",
        body: "First body",
      });
      expect(calls[1]?.changes).toMatchObject({
        status: "in-progress",
        replaceOld: ["- [ ] Ship it"],
        replaceNew: ["- [x] Ship it"],
      });
      expect(calls[2]?.changes.priority).toBe("high");
      expect(calls[3]?.changes.status).toBe("done");

      expect(yield* issueCalls({ threadIds: [], key: "app-k3x9mq" })).toEqual([]);

      const sql = yield* SqlClient.SqlClient;
      yield* sql`DROP TABLE orchestration_v2_projection_turn_items`;
      expect(yield* issueCalls({ threadIds: [lead, worker], key: "app-k3x9mq" })).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
);
