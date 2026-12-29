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
  }
>()("@t3tools/issue-tracker-zban/server/ZbanProjects") {}
