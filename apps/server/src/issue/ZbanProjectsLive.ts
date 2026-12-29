/**
 * The project folders the zban tracker may read: every T3 project's root, by title.
 *
 * @module issue/ZbanProjectsLive
 */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { IssueTrackerError } from "@t3tools/source-control-core/server/IssueTracker";
import * as ZbanProjects from "@t3tools/issue-tracker-zban/server/ZbanProjects";
import { ZBAN_KIND } from "@t3tools/issue-tracker-zban/shared/zban";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";

const make = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  return ZbanProjects.ZbanProjects.of({
    list: projects.listShells().pipe(
      Effect.map((shells) =>
        shells.map(({ title, workspaceRoot }) => ({ title, root: workspaceRoot })),
      ),
      Effect.mapError(
        (cause) =>
          new IssueTrackerError({
            tracker: ZBAN_KIND,
            operation: "listProjects",
            reason: "failed",
            detail: "The project list could not be read.",
            cause,
          }),
      ),
    ),
  });
});

export const layer = Layer.effect(ZbanProjects.ZbanProjects, make);
