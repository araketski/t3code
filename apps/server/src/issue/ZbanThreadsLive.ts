/**
 * The threads a zban issue is linked to, with what each was asked to do.
 *
 * @module issue/ZbanThreadsLive
 */
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { threadIssueKeysEqual } from "@t3tools/contracts/issue";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as ZbanThreads from "@t3tools/issue-tracker-zban/server/ZbanThreads";
import { ZBAN_KIND } from "@t3tools/issue-tracker-zban/shared/zban";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { listLinkedIssueThreads } from "./linkedThreads.ts";

const decodeWork = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: ThreadId,
      model: Schema.NullOr(Schema.String),
      prompt: Schema.NullOr(Schema.String),
    }),
  ),
);

/** `taskPrompt` opens a delegated task with its role, which T3 stores nowhere else by child. */
const ROLE_LINE = /^Act as the (\w+) sub-agent for this task\./;

function runOf(shell: OrchestrationV2ThreadShell): ZbanThreads.LinkedThread["run"] {
  if (shell.activityRunStatus != null) return "active";
  switch (shell.status) {
    case "completed":
    case "failed":
      return shell.status;
    case "interrupted":
    case "cancelled":
      return "stopped";
    default:
      return null;
  }
}

// @mara implements REQ-ZBAN-ACTIVITY
const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* ProjectionStore.ProjectionStoreV2;

  const linkedTo = Effect.fn("ZbanThreadsLive.linkedTo")(
    function* (issue: { readonly scope: string; readonly key: string }) {
      const key = { tracker: ZBAN_KIND, host: "zban", ...issue };
      const linked = yield* listLinkedIssueThreads(key).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      if (linked.threads.length === 0) return [];
      const threadIds = linked.threads.map(({ id }) => id);
      const { threads, archivedThreads } = yield* store.getShellSnapshot({ threadIds });
      // A thread's own model is the one its next run will use.
      const rows = yield* sql`
        SELECT t.thread_id AS id,
          (SELECT json_extract(run.payload_json, '$.modelSelection.model')
            FROM orchestration_v2_projection_runs AS run
            WHERE run.thread_id = t.thread_id
              AND json_extract(run.payload_json, '$.startedAt') IS NOT NULL
            ORDER BY run.ordinal DESC LIMIT 1) AS model,
          (SELECT substr(json_extract(task.payload_json, '$.prompt'), 1, 100)
            FROM orchestration_v2_projection_subagents AS task
            WHERE task.child_thread_id = t.thread_id AND task.origin = 'app_owned'
            ORDER BY task.started_at, task.subagent_id LIMIT 1) AS prompt
        FROM orchestration_v2_projection_threads AS t
        WHERE ${sql.in("t.thread_id", threadIds)}
      `.pipe(NodeSqliteClient.readOnly, Effect.flatMap(decodeWork));
      const work = new Map(rows.map((row) => [row.id, row]));
      return [...threads, ...archivedThreads].flatMap((shell) => {
        const link = shell.issues?.find((candidate) => threadIssueKeysEqual(candidate, key));
        if (link === undefined) return [];
        const { model, prompt } = work.get(shell.id) ?? { model: null, prompt: null };
        return [
          {
            id: shell.id,
            model: model ?? shell.modelSelection.model,
            role: prompt?.match(ROLE_LINE)?.[1] ?? null,
            linkedAt: link.linkedAt,
            run: runOf(shell),
          },
        ];
      });
    },
    // An interrupted read must stay one, or the server would cache the issue without its threads.
    Effect.catchCause((cause) =>
      Cause.hasInterrupts(cause)
        ? Effect.interrupt
        : Effect.logWarning("Could not read the threads of a zban issue.", cause).pipe(
            Effect.as<ReadonlyArray<ZbanThreads.LinkedThread>>([]),
          ),
    ),
  );

  return ZbanThreads.ZbanThreads.of({ linkedTo });
});

export const layer = Layer.effect(ZbanThreads.ZbanThreads, make).pipe(
  Layer.provide(ProjectionStore.layer),
);
