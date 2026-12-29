/**
 * The project folders the zban tracker may read: every T3 project's root, by title, and the same
 * folder in its other worktrees. A project that holds zban issues reads them without a choice in
 * Settings.
 *
 * @module issue/ZbanProjectsLive
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { IssueTrackerError } from "@t3tools/source-control-core/server/IssueTracker";
import * as ZbanProjects from "@t3tools/issue-tracker-zban/server/ZbanProjects";
import { ZBAN_KIND } from "@t3tools/issue-tracker-zban/shared/zban";

import { PersistenceSqlError } from "../persistence/Errors.ts";
import * as IssueTrackerBindings from "../persistence/IssueTrackerBindings.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

const make = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const worktrees = Effect.fn("ZbanProjectsLive.worktrees")(
    function* (root: string, holds: (folder: string) => Effect.Effect<boolean>) {
      const registered: string[] = [];
      // Refusing each one skips its git check, and a project can have hundreds.
      yield* git.listWorktreePaths(root, (worktree) => {
        registered.push(worktree);
        return false;
      });
      const folder = yield* fileSystem.realPath(root);
      // A worktree can lie inside another one, and the project in a folder below its worktree.
      const own = registered
        .filter((worktree) => isWithinRoot(path, folder, worktree))
        .sort((a, b) => b.length - a.length)[0];
      if (own === undefined) return [];
      const below = path.relative(own, folder);
      const held = yield* Effect.filter(
        registered.filter((worktree) => worktree !== own),
        (worktree) => holds(path.join(worktree, below)),
        { concurrency: 16 },
      );
      if (held.length === 0) return [];
      // A registered path can have become another repository's checkout, which this leaves out.
      const verified = yield* git.listWorktreePaths(root, (worktree) => held.includes(worktree));
      // The folder below it can still be a link that leads out.
      const inPlace = yield* Effect.filter(verified, (worktree) =>
        Effect.zipWith(
          fileSystem.realPath(path.join(worktree, below)),
          fileSystem.realPath(worktree),
          (real, top) => real === path.join(top, below),
        ).pipe(Effect.orElseSucceed(() => false)),
      );
      return inPlace.map((worktree) => path.join(worktree, below));
    },
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  );

  return ZbanProjects.ZbanProjects.of({
    worktrees,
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

/** The bindings saved in Settings, and its own folder for a project that has none and holds `.zban/`. */
export const layerBindings = Layer.effect(
  IssueTrackerBindings.IssueTrackerBindingsRepository,
  Effect.gen(function* () {
    const saved = yield* IssueTrackerBindings.IssueTrackerBindingsRepository;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const list = Effect.fn("ZbanProjectsLive.listBindings")(function* (projectId?: ProjectId) {
      const chosen = yield* saved.list(projectId);
      const shells = yield* projects
        .listShells(projectId === undefined ? {} : { projectIds: [projectId] })
        .pipe(
          Effect.mapError(
            (cause) => new PersistenceSqlError({ operation: "listZbanProjectFolders", cause }),
          ),
        );
      const own = yield* Effect.filter(
        shells.filter(({ id }) => !chosen.has(id)),
        ({ workspaceRoot }) =>
          fileSystem
            .exists(path.join(workspaceRoot, ".zban", "config.toml"))
            .pipe(Effect.orElseSucceed(() => false)),
        { concurrency: 8 },
      );
      return new Map([
        ...chosen,
        ...own.map(
          ({ id, workspaceRoot }) => [id, { tracker: ZBAN_KIND, scope: workspaceRoot }] as const,
        ),
      ]);
    });
    return IssueTrackerBindings.IssueTrackerBindingsRepository.of({ ...saved, list });
  }),
).pipe(Layer.provide(IssueTrackerBindings.layer));
