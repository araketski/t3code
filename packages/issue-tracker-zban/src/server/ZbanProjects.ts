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
      holds: (folder: string) => Effect.Effect<boolean>,
    ) => Effect.Effect<ReadonlyArray<string>>;
  }
>()("@t3tools/issue-tracker-zban/server/ZbanProjects") {}
