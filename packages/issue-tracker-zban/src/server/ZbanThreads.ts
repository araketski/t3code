import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { PullRequestState } from "@t3tools/contracts/pullRequest";

/** A pull request linked to one of an issue's linked T3 threads. */
export interface LinkedThreadPullRequest {
  /** Canonical host-aware identity (e.g. `github.com/owner/repo#12`). */
  readonly key: string;
  readonly repository: string;
  readonly number: number;
  readonly url: string;
  readonly title: string | null;
  readonly headBranch: string | null;
  readonly state: PullRequestState | null;
  readonly isDraft: boolean;
  readonly linkedAt: string;
  readonly syncedAt: string | null;
}

/** A T3 thread that an issue is linked to. */
export interface LinkedThread {
  readonly id: ThreadId;
  readonly model: string;
  readonly linkedAt: string;
  /** What the thread that delegated this one asked it to be, or null for any other thread. */
  readonly role: string | null;
  /** How its latest run stands, or null before the first. */
  readonly run: "active" | "completed" | "failed" | "stopped" | null;
  /** The thread's worktree folder when it works outside the project root, or null. */
  readonly worktreePath: string | null;
  /** Number of issues currently linked to this thread, used to disambiguate its pull requests. */
  readonly issueCount: number;
  /** Non-dismissed pull requests linked to this thread. */
  readonly pullRequests: ReadonlyArray<LinkedThreadPullRequest>;
}

/** Structured mutation fields captured from a completed zban MCP `create_issue` or `update_issue` call. */
export interface IssueToolChanges {
  readonly title: string | null;
  readonly status: string | null;
  readonly type: string | null;
  readonly priority: string | null;
  readonly parent: string | null;
  readonly noParent: boolean;
  readonly discoveredFrom: string | null;
  readonly noDiscoveredFrom: boolean;
  readonly addBlockedBy: ReadonlyArray<string>;
  readonly removeBlockedBy: ReadonlyArray<string>;
  readonly addRelated: ReadonlyArray<string>;
  readonly removeRelated: ReadonlyArray<string>;
  readonly addTag: ReadonlyArray<string>;
  readonly removeTag: ReadonlyArray<string>;
  readonly append: string | null;
  readonly body: string | null;
  readonly replaceOld: ReadonlyArray<string>;
  readonly replaceNew: ReadonlyArray<string>;
  readonly handoff: string | null;
  readonly noHandoff: boolean;
}

/** A completed zban MCP mutation call stored on one of an issue's linked threads. */
export interface IssueToolCall {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly model: string | null;
  readonly at: string;
  readonly action: "create" | "update";
  readonly changes: IssueToolChanges;
  /** `closed_at` returned by zban when the call closed the issue, or null. */
  readonly outputClosedAt: string | null;
}

/** The threads that issues are linked to. The server reads them from its own database. */
export class ZbanThreads extends Context.Service<
  ZbanThreads,
  {
    /** Empty if they cannot be read, as an issue is worth showing without them. */
    readonly linkedTo: (issue: {
      readonly scope: string;
      readonly key: string;
    }) => Effect.Effect<ReadonlyArray<LinkedThread>>;
    /**
     * Distinct non-null worktree folders of non-sideChat threads linked to zban issues in `scope`,
     * keyed by lowercase issue key. When `keys` is given, narrows to those lowercase keys.
     * Empty map if they cannot be read.
     */
    readonly linkedWorktrees: (input: {
      readonly scope: string;
      readonly keys?: ReadonlyArray<string>;
    }) => Effect.Effect<ReadonlyMap<string, ReadonlyArray<string>>>;
    /**
     * Completed zban MCP `create_issue` and `update_issue` calls targeting `key` made inside
     * `threadIds`, oldest first. Empty if they cannot be read.
     */
    readonly issueCalls: (input: {
      readonly threadIds: ReadonlyArray<ThreadId>;
      readonly key: string;
    }) => Effect.Effect<ReadonlyArray<IssueToolCall>>;
  }
>()("@t3tools/issue-tracker-zban/server/ZbanThreads") {}
