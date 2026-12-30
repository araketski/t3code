import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { IssueTrackerError } from "@t3tools/source-control-core/server/IssueTracker";

/** The folders zban issues may be read from. The server lists its projects' roots. */
export class ZbanProjects extends Context.Service<
  ZbanProjects,
  {
    readonly list: Effect.Effect<
      ReadonlyArray<{ readonly title: string; readonly root: string }>,
      IssueTrackerError
    >;
    /**
     * The same folder in those of the project's other worktrees where `holds` is true. It decides
     * before git verifies a worktree, which is slow. Empty for a project without git.
     */
    readonly worktrees: (
      root: string,
      holds: (folder: string, worktreeRoot: string) => Effect.Effect<boolean>,
    ) => Effect.Effect<ReadonlyArray<string>>;
    /**
     * Git blob SHA-1s of `.zban/<key>.md` and `.zban/archive/<key>.md` in each folder's HEAD
     * history, keyed by folder then lowercase key. Omits folders whose history could not be read.
     */
    readonly issueHistoryBlobs: (input: {
      readonly root: string;
      readonly requests: ReadonlyArray<{
        readonly folder: string;
        readonly keys: ReadonlyArray<string>;
      }>;
    }) => Effect.Effect<ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>>;
    /**
     * Last update UTC ISO timestamp for each `.zban/<key>.md` or `.zban/archive/<key>.md` in each
     * verified folder: file mtime when modified or untracked, otherwise newest commit touching the
     * issue in HEAD. Keyed by folder then lowercase key. Empty map outside git or on error.
     */
    readonly issueUpdateTimes: (input: {
      readonly root: string;
      readonly folders: ReadonlyArray<string>;
    }) => Effect.Effect<ReadonlyMap<string, ReadonlyMap<string, string>>>;
  }
>()("@t3tools/issue-tracker-zban/server/ZbanProjects") {}
