import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { EventId, NodeId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadIssueLink } from "@t3tools/contracts/issue";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import * as ZbanThreads from "@t3tools/issue-tracker-zban/server/ZbanThreads";
import { ZBAN_KIND } from "@t3tools/issue-tracker-zban/shared/zban";

import {
  makeNode,
  makeRun,
  makeThread,
  nodeUpdatedEvent,
  runEvent,
  TEST_PROVIDER_DRIVER,
  TEST_PROVIDER_INSTANCE_ID,
  threadCreatedEvent,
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
    const delegate = (child: string, role: "implementation" | "review" | "test", task: string) => {
      const id = NodeId.make(`task:${child}`);
      return store.apply({
        id: EventId.make(`event:task:${child}`),
        type: "subagent.updated",
        threadId: lead,
        nodeId: id,
        driver: TEST_PROVIDER_DRIVER,
        providerInstanceId: TEST_PROVIDER_INSTANCE_ID,
        occurredAt: now,
        payload: {
          id,
          threadId: lead,
          runId: null,
          parentNodeId: NodeId.make("lead-root"),
          origin: "app_owned",
          createdBy: "agent",
          driver: TEST_PROVIDER_DRIVER,
          providerInstanceId: TEST_PROVIDER_INSTANCE_ID,
          providerThreadId: null,
          childThreadId: ThreadId.make(child),
          nativeTaskRef: null,
          prompt: taskPrompt({ role, task }),
          title: null,
          model: null,
          status: "running",
          result: null,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
        },
      });
    };

    // A held message starts nothing until the user sends it.
    yield* addThread("lead", null, [{}, { status: "queued", queueHeld: true }]);
    // A follow-up cancelled before it started leaves the run before it working.
    yield* addThread(
      "worker",
      "subagent",
      [{ status: "running" }, { status: "cancelled", startedAt: null, completedAt: now }],
      { modelSelection: { instanceId: TEST_PROVIDER_INSTANCE_ID, model: "picked-for-later" } },
    );
    yield* addThread("reviewer", "subagent", [{ status: "running" }]);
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
    yield* delegate("worker", "implementation", "Do it");
    yield* delegate("reviewer", "review", "Compare worker with fork");
    yield* delegate("tester", "test", "Test it");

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

    const sql = yield* SqlClient.SqlClient;
    yield* sql`DROP TABLE orchestration_v2_projection_subagents`;
    expect(yield* linkedTo(issue)).toEqual([]);
  }).pipe(Effect.provide(layerTest)),
);
