import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as ZbanThreads from "@t3tools/issue-tracker-zban/server/ZbanThreads";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ZbanThreadsLive from "./ZbanThreadsLive.ts";

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

// @mara verifies REQ-ZBAN-ACTIVITY
it.effect("reads each linked thread's role from the call that made it, and its latest run", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { linkedTo } = yield* ZbanThreads.ZbanThreads;
    const at = "2026-12-01T00:00:00.000Z";
    const link = {
      tracker: "zban",
      host: "zban",
      scope: "/work/app",
      key: "APP-K3X9MQ",
      projectId: "project-1",
      url: "zban:///work/app/app-k3x9mq",
      source: "agent",
      linkedAt: at,
      displayKey: "app-k3x9mq",
      title: "An issue",
    };
    const addThread = Effect.fnUntraced(function* (
      id: string,
      parentThreadId: string | null,
      issues: ReadonlyArray<unknown>,
      runs: ReadonlyArray<string>,
    ) {
      const payload = yield* encode({
        modelSelection: { instanceId: "claude", model: `model-of-${id}` },
        lineage: { parentThreadId },
        issues,
      });
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES (${id}, 'project-1', ${id}, 'codex', 'full-access', 'default', ${at}, ${at}, ${payload})
      `;
      for (const [ordinal, status] of runs.entries())
        yield* sql`
          INSERT INTO orchestration_v2_projection_runs (
            run_id, thread_id, ordinal, provider, status, requested_at, payload_json
          ) VALUES (${`${id}-${ordinal}`}, ${id}, ${ordinal}, 'codex', ${status}, ${at}, '{}')
        `;
    });
    const delegate = Effect.fnUntraced(function* (ordinal: number, role: string, text: string) {
      const payload = yield* encode({
        toolName: "mcp__t3-code__delegate_task",
        input: { role, task: "Do it" },
        output: { structuredContent: { childThreadId: text } },
      });
      yield* sql`
        INSERT INTO orchestration_v2_projection_turn_items (
          turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
        ) VALUES (${`item-${ordinal}`}, 'lead', ${ordinal}, 'dynamic_tool', 'completed', ${at}, ${payload})
      `;
    });
    yield* addThread("lead", null, [link], ["completed", "waiting"]);
    yield* addThread("child-worker", "lead", [link], ["completed"]);
    yield* addThread("child-reviewer", "lead", [link], ["completed", "running"]);
    yield* addThread("elsewhere", "lead", [{ ...link, scope: "/work/other" }], ["running"]);
    yield* delegate(1, "implementation", "child-worker");
    // A later review names the thread it reviews.
    yield* delegate(2, "review", "child-reviewer after child-worker");

    const threads = yield* linkedTo({ scope: "/work/app", key: "app-k3x9mq" });
    expect(threads.map(({ id, role, run }) => [id, role, run]).sort()).toEqual([
      ["child-reviewer", "review", "active"],
      ["child-worker", "implementation", "completed"],
      ["lead", null, "active"],
    ]);
    expect(threads[0]).toMatchObject({ linkedAt: at, model: `model-of-${threads[0]!.id}` });

    yield* sql`DROP TABLE orchestration_v2_projection_runs`;
    expect(yield* linkedTo({ scope: "/work/app", key: "app-k3x9mq" })).toEqual([]);
  }).pipe(
    Effect.provide(ZbanThreadsLive.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory))),
  ),
);
