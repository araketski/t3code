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
import { parseIssueToolCall } from "@t3tools/issue-tracker-zban/server/issueChanges";
import { ZBAN_KIND } from "@t3tools/issue-tracker-zban/shared/zban";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { threadPullRequestKeyOf } from "../sourceControl/threadPullRequests.ts";
import { listLinkedIssueThreads } from "./linkedThreads.ts";

const decodeWork = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: ThreadId,
      model: Schema.NullOr(Schema.String),
      task: Schema.NullOr(Schema.String),
    }),
  ),
);

const decodeLinkedWorktrees = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      tracker: Schema.NullOr(Schema.String),
      host: Schema.NullOr(Schema.String),
      scope: Schema.NullOr(Schema.String),
      key: Schema.NullOr(Schema.String),
      worktreePath: Schema.NullOr(Schema.String),
    }),
  ),
);

const decodeIssueToolRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      threadId: ThreadId,
      ordinal: Schema.Number,
      status: Schema.String,
      updatedAt: Schema.String,
      runModel: Schema.NullOr(Schema.String),
      toolName: Schema.NullOr(Schema.String),
      toolSourceKey: Schema.NullOr(Schema.String),
      completedAt: Schema.NullOr(Schema.String),
      inputJson: Schema.Unknown,
      outputJson: Schema.Unknown,
    }),
  ),
);

function toJsonText(value: unknown): string | null {
  if (typeof value === "string") return value;
  return value == null ? null : JSON.stringify(value);
}

/** `taskPrompt` opens a child's first message with its role, on this server or another one. */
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

// @mara implements REQ-ZBAN-ISSUES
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
      // A thread's own model is the one its next run will use, so the last run that was not only
      // queued tells which one works or worked.
      const rows = yield* sql`
        SELECT t.thread_id AS id,
          (SELECT json_extract(run.payload_json, '$.modelSelection.model')
            FROM orchestration_v2_projection_runs AS run
            WHERE run.thread_id = t.thread_id
              AND run.status <> 'queued'
              AND NOT (run.status = 'cancelled'
                AND json_extract(run.payload_json, '$.startedAt') IS NULL)
            ORDER BY run.ordinal DESC LIMIT 1) AS model,
          (SELECT substr(json_extract(message.payload_json, '$.text'), 1, 100)
            FROM orchestration_v2_projection_messages AS message
            WHERE message.thread_id = t.thread_id AND message.role = 'user'
            ORDER BY message.created_at, message.message_id LIMIT 1) AS task
        FROM orchestration_v2_projection_threads AS t
        WHERE ${sql.in("t.thread_id", threadIds)}
      `.pipe(NodeSqliteClient.readOnly, Effect.flatMap(decodeWork));
      const work = new Map(rows.map((row) => [row.id, row]));
      return [...threads, ...archivedThreads].flatMap((shell) => {
        const link = shell.issues?.find((candidate) => threadIssueKeysEqual(candidate, key));
        if (link === undefined) return [];
        const { model, task } = work.get(shell.id) ?? { model: null, task: null };
        const pullRequests: ReadonlyArray<ZbanThreads.LinkedThreadPullRequest> = (
          shell.pullRequests ?? []
        ).flatMap((pr) =>
          pr.source === "stack-dismissed"
            ? []
            : [
                {
                  key: threadPullRequestKeyOf(pr),
                  repository: pr.repository,
                  number: pr.number,
                  url: pr.url,
                  title: pr.snapshot?.title ?? null,
                  headBranch: pr.snapshot?.headBranch ?? null,
                  state: pr.snapshot?.state ?? null,
                  isDraft: pr.snapshot?.isDraft ?? false,
                  linkedAt: pr.linkedAt,
                  syncedAt: pr.snapshot?.syncedAt ?? null,
                },
              ],
        );
        return [
          {
            id: shell.id,
            model: model ?? shell.modelSelection.model,
            role: task?.match(ROLE_LINE)?.[1] ?? null,
            linkedAt: link.linkedAt,
            run: runOf(shell),
            worktreePath: shell.worktreePath,
            issueCount: shell.issues?.length ?? 0,
            pullRequests,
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

  const linkedWorktrees = Effect.fn("ZbanThreadsLive.linkedWorktrees")(
    function* (input: { readonly scope: string; readonly keys?: ReadonlyArray<string> }) {
      const keys = input.keys;
      if (keys !== undefined && keys.length === 0) return new Map<string, ReadonlyArray<string>>();
      const trimmedScope = input.scope.trim();
      const hasNonAsciiScope = /[^\x00-\x7f]/.test(trimmedScope);
      // Keep the side-chat check inside CASE so SQLite walks the partial issues index instead of
      // re-parsing every thread's payload.
      const rows = yield* sql`
        SELECT
          json_extract(link.value, '$.tracker') AS tracker,
          json_extract(link.value, '$.host') AS host,
          json_extract(link.value, '$.scope') AS scope,
          json_extract(link.value, '$.key') AS key,
          json_extract(t.payload_json, '$.worktreePath') AS "worktreePath"
        FROM orchestration_v2_projection_threads AS t
        JOIN json_each(t.payload_json, '$.issues') AS link
        WHERE t.deleted_at IS NULL
          AND (CASE WHEN json_valid(t.payload_json)
               THEN json_type(t.payload_json, '$.issues[0]')
               END) IS NOT NULL
          AND CASE WHEN json_extract(link.value, '$.tracker') = ${ZBAN_KIND}
              AND (${hasNonAsciiScope ? 1 : 0} = 1
                OR lower(json_extract(link.value, '$.scope')) = ${trimmedScope.toLowerCase()})
            THEN json_extract(t.payload_json, '$.lineage.sideChat') IS NOT 1
            ELSE 0
          END
      `.pipe(NodeSqliteClient.readOnly, Effect.flatMap(decodeLinkedWorktrees));
      const wanted =
        keys === undefined ? undefined : new Set(keys.map((key) => key.trim().toLowerCase()));
      const grouped = new Map<string, Set<string>>();
      for (const row of rows) {
        if (
          row.tracker !== ZBAN_KIND ||
          row.host === null ||
          row.scope === null ||
          row.key === null
        ) {
          continue;
        }
        const key = {
          tracker: ZBAN_KIND,
          host: row.host,
          scope: row.scope,
          key: row.key,
        };
        if (
          !threadIssueKeysEqual(key, {
            tracker: ZBAN_KIND,
            host: "zban",
            scope: input.scope,
            key: row.key,
          })
        ) {
          continue;
        }
        const issueKey = row.key.trim().toLowerCase();
        if (wanted !== undefined && !wanted.has(issueKey)) continue;
        let paths = grouped.get(issueKey);
        if (paths === undefined) {
          paths = new Set();
          grouped.set(issueKey, paths);
        }
        if (row.worktreePath !== null && row.worktreePath.trim().length > 0) {
          paths.add(row.worktreePath);
        }
      }
      const result = new Map<string, ReadonlyArray<string>>();
      for (const [issueKey, paths] of grouped) result.set(issueKey, [...paths]);
      return result;
    },
    // An interrupted read must stay one, or the server would cache the issue without its worktrees.
    Effect.catchCause((cause) =>
      Cause.hasInterrupts(cause)
        ? Effect.interrupt
        : Effect.logWarning("Could not read the linked worktrees of zban issues.", cause).pipe(
            Effect.as<ReadonlyMap<string, ReadonlyArray<string>>>(new Map()),
          ),
    ),
  );

  const issueCalls = Effect.fn("ZbanThreadsLive.issueCalls")(
    function* (input: { readonly threadIds: ReadonlyArray<ThreadId>; readonly key: string }) {
      if (input.threadIds.length === 0) return [];
      // SQLite prefilters completed create/update calls before parseIssueToolCall checks provider/key.
      const rows = yield* sql`
        SELECT
          i.turn_item_id AS id,
          i.thread_id AS threadId,
          i.ordinal AS ordinal,
          i.status AS status,
          i.updated_at AS updatedAt,
          json_extract(r.payload_json, '$.modelSelection.model') AS runModel,
          json_extract(i.payload_json, '$.toolName') AS toolName,
          json_extract(i.payload_json, '$.toolSource.key') AS toolSourceKey,
          json_extract(i.payload_json, '$.completedAt') AS completedAt,
          json_extract(i.payload_json, '$.input') AS inputJson,
          json_extract(i.payload_json, '$.output') AS outputJson
        FROM orchestration_v2_projection_turn_items AS i
        LEFT JOIN orchestration_v2_projection_runs AS r ON r.run_id = i.run_id
        WHERE ${sql.in("i.thread_id", input.threadIds)}
          AND i.type = 'dynamic_tool'
          AND i.status = 'completed'
          AND json_valid(i.payload_json)
          AND (
            lower(json_extract(i.payload_json, '$.toolName')) LIKE '%create_issue'
            OR lower(json_extract(i.payload_json, '$.toolName')) LIKE '%update_issue'
          )
      `.pipe(NodeSqliteClient.readOnly, Effect.flatMap(decodeIssueToolRows));
      const calls = rows.flatMap((row) => {
        const call = parseIssueToolCall(
          {
            ...row,
            inputJson: toJsonText(row.inputJson),
            outputJson: toJsonText(row.outputJson),
          },
          input.key,
        );
        return call === null ? [] : [{ call, ordinal: row.ordinal }];
      });
      // SQLite walks the thread-type index best without ORDER BY, so sort by time here.
      calls.sort(
        (a, b) =>
          Date.parse(a.call.at) - Date.parse(b.call.at) ||
          a.ordinal - b.ordinal ||
          a.call.id.localeCompare(b.call.id),
      );
      return calls.map(({ call }) => call);
    },
    // An interrupted read must stay one, or the server would cache the issue without its calls.
    Effect.catchCause((cause) =>
      Cause.hasInterrupts(cause)
        ? Effect.interrupt
        : Effect.logWarning("Could not read the stored tool calls of a zban issue.", cause).pipe(
            Effect.as<ReadonlyArray<ZbanThreads.IssueToolCall>>([]),
          ),
    ),
  );

  return ZbanThreads.ZbanThreads.of({ linkedTo, linkedWorktrees, issueCalls });
});

export const layer = Layer.effect(ZbanThreads.ZbanThreads, make).pipe(
  Layer.provide(ProjectionStore.layer),
);
