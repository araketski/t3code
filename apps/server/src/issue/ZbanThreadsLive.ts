/**
 * The threads a zban issue is linked to, with what each was asked to do. The role is in no thread
 * record, only in the stored `delegate_task` call of the thread that delegated it.
 *
 * @module issue/ZbanThreadsLive
 */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ThreadIssueLink, threadIssueKeysEqual } from "@t3tools/contracts/issue";
import { OrchestrationV2RunStatus } from "@t3tools/contracts/orchestrationV2";
import * as ZbanThreads from "@t3tools/issue-tracker-zban/server/ZbanThreads";
import { ZBAN_KIND } from "@t3tools/issue-tracker-zban/shared/zban";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

import { listLinkedIssueThreads } from "./linkedThreads.ts";

const decodeThreads = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: ThreadId,
      model: Schema.String,
      issues: Schema.fromJsonString(Schema.Array(ThreadIssueLink)),
      status: Schema.NullOr(OrchestrationV2RunStatus),
      role: Schema.NullOr(Schema.String),
    }),
  ),
);

function runOf(status: OrchestrationV2RunStatus | null): ZbanThreads.LinkedThread["run"] {
  switch (status) {
    case null:
    case "rolled_back":
      return null;
    case "completed":
    case "failed":
      return status;
    case "interrupted":
    case "cancelled":
      return "stopped";
    default:
      return "active";
  }
}

// @mara implements REQ-ZBAN-ACTIVITY
const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const linkedTo = Effect.fn("ZbanThreadsLive.linkedTo")(
    function* (issue: { readonly scope: string; readonly key: string }) {
      const key = { tracker: ZBAN_KIND, host: "zban", ...issue };
      const { threads } = yield* listLinkedIssueThreads(key).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      if (threads.length === 0) return [];
      // The first call to name a child is the one that made it; a later one may cite it.
      const rows = yield* sql`
        SELECT t.thread_id AS id,
          json_extract(t.payload_json, '$.modelSelection.model') AS model,
          json_extract(t.payload_json, '$.issues') AS issues,
          (SELECT run.status FROM orchestration_v2_projection_runs AS run
            WHERE run.thread_id = t.thread_id ORDER BY run.ordinal DESC LIMIT 1) AS status,
          (SELECT json_extract(item.payload_json, '$.input.role')
            FROM orchestration_v2_projection_turn_items AS item
            WHERE item.thread_id = json_extract(t.payload_json, '$.lineage.parentThreadId')
              AND item.type = 'dynamic_tool'
              AND instr(item.payload_json, t.thread_id) > 0
              AND json_extract(item.payload_json, '$.toolName') LIKE '%delegate_task'
            ORDER BY item.ordinal LIMIT 1) AS role
        FROM orchestration_v2_projection_threads AS t
        WHERE ${sql.in(
          "t.thread_id",
          threads.map(({ id }) => id),
        )}
      `.pipe(NodeSqliteClient.readOnly, Effect.flatMap(decodeThreads));
      return rows.flatMap(({ id, model, issues, status, role }) => {
        const link = issues.find((candidate) => threadIssueKeysEqual(candidate, key));
        return link === undefined
          ? []
          : [{ id, model, role, linkedAt: link.linkedAt, run: runOf(status) }];
      });
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not read the threads of a zban issue.", cause).pipe(
        Effect.as<ReadonlyArray<ZbanThreads.LinkedThread>>([]),
      ),
    ),
  );

  return ZbanThreads.ZbanThreads.of({ linkedTo });
});

export const layer = Layer.effect(ZbanThreads.ZbanThreads, make);
