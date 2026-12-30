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

// @mara implements ADR-5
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

  const issueHistoryBlobs = Effect.fn("ZbanProjectsLive.issueHistoryBlobs")(
    function* (input: {
      readonly root: string;
      readonly requests: ReadonlyArray<{
        readonly folder: string;
        readonly keys: ReadonlyArray<string>;
      }>;
    }) {
      if (input.requests.length === 0) {
        return new Map<string, ReadonlyMap<string, ReadonlySet<string>>>();
      }
      const listed = yield* git.execute({
        operation: "ZbanProjectsLive.worktreeHeads",
        cwd: input.root,
        args: ["worktree", "list", "--porcelain", "-z"],
        maxOutputBytes: 16 * 1024 * 1024,
        appendTruncationMarker: true,
      });
      if (listed.stdoutTruncated) {
        return new Map<string, ReadonlyMap<string, ReadonlySet<string>>>();
      }
      const worktrees: Array<{ worktree: string; head: string | null }> = [];
      for (const record of listed.stdout.split("\0\0")) {
        const [header, ...fields] = record.split("\0");
        if (!header?.startsWith("worktree ")) continue;
        if (
          fields.some(
            (field) => field === "bare" || field === "prunable" || field.startsWith("prunable "),
          )
        ) {
          continue;
        }
        const worktree = header.slice("worktree ".length);
        if (!path.isAbsolute(worktree)) continue;
        const headField = fields.find((field) => field.startsWith("HEAD "));
        worktrees.push({
          worktree: path.normalize(worktree),
          head: headField === undefined ? null : headField.slice("HEAD ".length) || null,
        });
      }

      const realRoot = yield* fileSystem.realPath(input.root);
      const entries = (yield* Effect.forEach(
        worktrees,
        (worktree) =>
          fileSystem.realPath(worktree.worktree).pipe(
            Effect.map((realPath) => ({ ...worktree, realPath })),
            Effect.orElseSucceed(() => null),
          ),
        { concurrency: 16 },
      )).filter((entry) => entry !== null);
      const own = entries
        .filter((entry) => isWithinRoot(path, realRoot, entry.realPath))
        .sort((a, b) => b.realPath.length - a.realPath.length)[0];
      if (own === undefined) {
        return new Map<string, ReadonlyMap<string, ReadonlySet<string>>>();
      }

      const below = path.relative(own.realPath, realRoot);
      const posixBelow = below === "" ? "" : below.split(path.sep).join("/");
      const zbanPrefix = posixBelow === "" ? ".zban/" : `${posixBelow}/.zban/`;

      const matched: Array<{
        readonly folder: string;
        readonly keys: ReadonlyArray<string>;
        readonly worktree: (typeof entries)[number];
      }> = [];
      for (const request of input.requests) {
        const realFolder = yield* fileSystem
          .realPath(request.folder)
          .pipe(Effect.orElseSucceed(() => null));
        if (realFolder === null) continue;
        const worktree = entries.find((entry) => path.join(entry.realPath, below) === realFolder);
        if (worktree === undefined) continue;
        matched.push({ folder: request.folder, keys: request.keys, worktree });
      }

      const foreign = new Set(
        matched
          .filter(({ worktree }) => worktree.worktree !== own.worktree)
          .map(({ worktree }) => worktree.worktree),
      );
      const verified =
        foreign.size === 0
          ? new Set<string>()
          : new Set(yield* git.listWorktreePaths(input.root, (worktree) => foreign.has(worktree)));
      const usable: typeof matched = [];
      for (const candidate of matched) {
        if (
          candidate.worktree.worktree !== own.worktree &&
          !verified.has(candidate.worktree.worktree)
        ) {
          continue;
        }
        const realBelow = yield* fileSystem
          .realPath(path.join(candidate.worktree.worktree, below))
          .pipe(Effect.orElseSucceed(() => null));
        if (realBelow !== path.join(candidate.worktree.realPath, below)) continue;
        usable.push(candidate);
      }

      const result = new Map<string, ReadonlyMap<string, ReadonlySet<string>>>();
      const groups = new Map<
        string,
        {
          readonly requests: Array<{
            readonly folder: string;
            readonly keys: ReadonlyArray<string>;
          }>;
          readonly keys: Set<string>;
        }
      >();
      for (const candidate of usable) {
        const head = candidate.worktree.head;
        if (head === null || /^0+$/.test(head)) {
          result.set(candidate.folder, new Map());
          continue;
        }
        const keys = candidate.keys.map((key) => key.toLowerCase());
        let group = groups.get(head);
        if (group === undefined) {
          group = { requests: [], keys: new Set() };
          groups.set(head, group);
        }
        group.requests.push({ folder: candidate.folder, keys });
        for (const key of keys) group.keys.add(key);
      }

      yield* Effect.forEach(
        [...groups],
        ([head, group]) =>
          Effect.gen(function* () {
            if (group.keys.size === 0) {
              for (const request of group.requests) result.set(request.folder, new Map());
              return;
            }
            const pathspecs = [...group.keys].flatMap((key) => [
              `${zbanPrefix}${key}.md`,
              `${zbanPrefix}archive/${key}.md`,
            ]);
            const logged = yield* git
              .execute({
                operation: "ZbanProjectsLive.issueHistoryBlobs",
                cwd: own.worktree,
                args: [
                  "--literal-pathspecs",
                  "-c",
                  "core.quotePath=false",
                  "log",
                  "--root",
                  "-m",
                  "--no-renames",
                  "--raw",
                  "-z",
                  "--no-abbrev",
                  "--format=",
                  head,
                  "--",
                  ...pathspecs,
                ],
                maxOutputBytes: 16 * 1024 * 1024,
                appendTruncationMarker: true,
              })
              .pipe(Effect.orElseSucceed(() => null));
            if (logged === null || logged.stdoutTruncated) return;

            const blobs = new Map<string, Set<string>>();
            const tokens = logged.stdout.split("\0");
            for (let index = 0; index < tokens.length;) {
              const meta = tokens[index];
              if (meta === undefined || !meta.startsWith(":")) {
                index += 1;
                continue;
              }
              const filePath = tokens[index + 1];
              index += 2;
              if (filePath === undefined) continue;
              const parts = meta.slice(1).split(" ");
              const oldSha = parts[2];
              const newSha = parts[3];
              if (!filePath.startsWith(zbanPrefix)) continue;
              const rest = filePath.slice(zbanPrefix.length);
              const name = rest.startsWith("archive/") ? rest.slice("archive/".length) : rest;
              if (name.includes("/") || !name.endsWith(".md")) continue;
              const key = name.slice(0, -3).toLowerCase();
              let set = blobs.get(key);
              for (const sha of [oldSha, newSha]) {
                if (sha === undefined || sha === "" || /^0+$/.test(sha)) continue;
                if (set === undefined) {
                  set = new Set();
                  blobs.set(key, set);
                }
                set.add(sha);
              }
            }

            for (const request of group.requests) {
              const requested = new Map<string, ReadonlySet<string>>();
              for (const key of request.keys) {
                const set = blobs.get(key);
                if (set !== undefined && set.size > 0) requested.set(key, set);
              }
              result.set(request.folder, requested);
            }
          }),
        { concurrency: 8 },
      );
      return result;
    },
    Effect.orElseSucceed(
      (): ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>> => new Map(),
    ),
  );

  return ZbanProjects.ZbanProjects.of({
    worktrees,
    issueHistoryBlobs,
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
