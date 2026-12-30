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
import {
  issueHistoryLogArgs,
  parseIssueHistoryBlobs,
} from "@t3tools/issue-tracker-zban/server/copyChoice";
import * as ZbanProjects from "@t3tools/issue-tracker-zban/server/ZbanProjects";
import { ZBAN_KIND } from "@t3tools/issue-tracker-zban/shared/zban";

import { PersistenceSqlError } from "../persistence/Errors.ts";
import * as IssueTrackerBindings from "../persistence/IssueTrackerBindings.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

interface WorktreeEntry {
  readonly worktree: string;
  readonly realPath: string;
  readonly head: string | null;
}

// @mara implements ADR-5
const make = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const layout = Effect.fn("ZbanProjectsLive.layout")(function* (root: string) {
    const listed = yield* git.execute({
      operation: "ZbanProjectsLive.worktreeHeads",
      cwd: root,
      args: ["worktree", "list", "--porcelain", "-z"],
      maxOutputBytes: 16 * 1024 * 1024,
      appendTruncationMarker: true,
    });
    if (listed.stdoutTruncated) return null;
    const raw: Array<{ readonly worktree: string; readonly head: string | null }> = [];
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
      raw.push({
        worktree: path.normalize(worktree),
        head: headField === undefined ? null : headField.slice("HEAD ".length) || null,
      });
    }
    const realRoot = yield* fileSystem.realPath(root);
    const entries = (yield* Effect.forEach(
      raw,
      (entry) =>
        fileSystem.realPath(entry.worktree).pipe(
          Effect.map((realPath): WorktreeEntry => ({ ...entry, realPath })),
          Effect.orElseSucceed(() => null),
        ),
      { concurrency: 16 },
    )).filter((entry): entry is WorktreeEntry => entry !== null);
    // A worktree can lie inside another one, and the project in a folder below its worktree.
    const own = entries
      .filter((entry) => isWithinRoot(path, realRoot, entry.realPath))
      .sort((a, b) => b.realPath.length - a.realPath.length)[0];
    if (own === undefined) return null;
    return { own, below: path.relative(own.realPath, realRoot), entries };
  });

  const verifyInPlace = Effect.fn("ZbanProjectsLive.verifyInPlace")(function* (
    root: string,
    own: WorktreeEntry,
    below: string,
    selected: ReadonlyArray<WorktreeEntry>,
  ) {
    const foreign = new Set(
      selected.filter((entry) => entry.worktree !== own.worktree).map((entry) => entry.worktree),
    );
    // A registered path can have become another repository's checkout, which this leaves out.
    const verified =
      foreign.size === 0
        ? new Set<string>()
        : new Set(yield* git.listWorktreePaths(root, (worktree) => foreign.has(worktree)));
    return yield* Effect.filter(
      selected.filter((entry) => entry.worktree === own.worktree || verified.has(entry.worktree)),
      (entry) =>
        // The folder below it can still be a link that leads out.
        fileSystem.realPath(path.join(entry.worktree, below)).pipe(
          Effect.map((real) => real === path.join(entry.realPath, below)),
          Effect.orElseSucceed(() => false),
        ),
      { concurrency: 16 },
    );
  });

  const worktrees = Effect.fn("ZbanProjectsLive.worktrees")(
    function* (
      root: string,
      holds: (folder: string, worktreeRoot: string) => Effect.Effect<boolean>,
    ) {
      const state = yield* layout(root);
      if (state === null) return [];
      const { own, below, entries } = state;
      const held = yield* Effect.filter(
        entries.filter((entry) => entry.worktree !== own.worktree),
        (entry) => holds(path.join(entry.worktree, below), entry.worktree),
        { concurrency: 16 },
      );
      if (held.length === 0) return [];
      const valid = yield* verifyInPlace(root, own, below, held);
      return valid.map((entry) => path.join(entry.worktree, below));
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
      const state = yield* layout(input.root);
      if (state === null) {
        return new Map<string, ReadonlyMap<string, ReadonlySet<string>>>();
      }
      const { own, below, entries } = state;
      const posixBelow = below === "" ? "" : below.split(path.sep).join("/");
      const zbanPrefix = posixBelow === "" ? ".zban/" : `${posixBelow}/.zban/`;
      const byRealFolder = new Map(
        entries.map((entry) => [path.join(entry.realPath, below), entry]),
      );

      const matched = (yield* Effect.forEach(
        input.requests,
        (request) =>
          fileSystem.realPath(request.folder).pipe(
            Effect.map((realFolder) => {
              const entry = byRealFolder.get(realFolder);
              return entry === undefined
                ? null
                : { folder: request.folder, keys: request.keys, entry };
            }),
            Effect.orElseSucceed(() => null),
          ),
        { concurrency: 16 },
      )).filter((item) => item !== null);

      const validEntries = new Set(
        (yield* verifyInPlace(input.root, own, below, [
          ...new Set(matched.map((item) => item.entry)),
        ])).map((entry) => entry.worktree),
      );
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
      for (const item of matched) {
        if (!validEntries.has(item.entry.worktree)) continue;
        const { head } = item.entry;
        if (head === null || /^0+$/.test(head)) {
          result.set(item.folder, new Map());
          continue;
        }
        if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(head)) continue;
        const keys = item.keys.map((key) => key.toLowerCase());
        let group = groups.get(head);
        if (group === undefined) {
          group = { requests: [], keys: new Set() };
          groups.set(head, group);
        }
        group.requests.push({ folder: item.folder, keys });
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
            const logged = yield* git
              .execute({
                operation: "ZbanProjectsLive.issueHistoryBlobs",
                cwd: own.worktree,
                args: issueHistoryLogArgs(head, zbanPrefix, [...group.keys]),
                maxOutputBytes: 16 * 1024 * 1024,
                appendTruncationMarker: true,
              })
              .pipe(Effect.orElseSucceed(() => null));
            if (logged === null || logged.stdoutTruncated) return;

            const blobs = parseIssueHistoryBlobs(logged.stdout, zbanPrefix);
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

  const issueUpdateTimes: ZbanProjects.ZbanProjects["Service"]["issueUpdateTimes"] = () =>
    Effect.succeed(new Map());

  return ZbanProjects.ZbanProjects.of({
    worktrees,
    issueHistoryBlobs,
    issueUpdateTimes,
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
