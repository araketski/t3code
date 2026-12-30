import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { IssueTrackerKind } from "@t3tools/contracts/issue";
import * as ZbanProjects from "@t3tools/issue-tracker-zban/server/ZbanProjects";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as IssueTrackerBindings from "../persistence/IssueTrackerBindings.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ZbanProjectsLive from "./ZbanProjectsLive.ts";

const layer = Layer.mergeAll(ZbanProjectsLive.layer, ZbanProjectsLive.layerBindings).pipe(
  Layer.provideMerge(Layer.mergeAll(ProjectStore.layer, GitVcsDriver.layer)),
  Layer.provideMerge(
    Layer.mergeAll(
      SqlitePersistence.layerMemory,
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-zban-projects-test-" }),
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const testGitConfig = ["-c", "user.name=t", "-c", "user.email=t@example.com"] as const;

const runGitRaw = (
  cwd: string,
  args: ReadonlyArray<string>,
  options: { readonly allowNonZeroExit?: boolean; readonly env?: NodeJS.ProcessEnv } = {},
) =>
  Effect.gen(function* () {
    const git = yield* GitVcsDriver.GitVcsDriver;
    return yield* git.execute({
      operation: "zban-projects-history-test",
      cwd,
      args: [...testGitConfig, ...args],
      allowNonZeroExit: options.allowNonZeroExit ?? false,
      ...(options.env === undefined ? {} : { env: options.env }),
    });
  });

const runGit = (cwd: string, ...args: string[]) => runGitRaw(cwd, args);

const writeFile = (file: string, contents: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
    yield* fileSystem.writeFileString(file, contents);
  });

const initRepo = (folder: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    yield* fileSystem.makeDirectory(folder, { recursive: true });
    yield* runGit(folder, "init", "--quiet", "-b", "main");
  });

const commitAll = (cwd: string, message: string, committedAt?: string) =>
  Effect.gen(function* () {
    yield* runGit(cwd, "add", "-A");
    yield* runGitRaw(
      cwd,
      ["commit", "--quiet", "-m", message],
      committedAt === undefined ? {} : { env: { ...process.env, GIT_COMMITTER_DATE: committedAt } },
    );
  });

const setFileMtime = (file: string, iso: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const at = DateTime.toDateUtc(DateTime.makeUnsafe(iso));
    yield* fileSystem.utimes(file, at, at);
  });

const hashObject = (cwd: string, file: string) =>
  runGit(cwd, "hash-object", file).pipe(Effect.map((result) => result.stdout.trim()));

const tempBase = () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    return yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-history-" }),
    );
  });

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it.effect("records root commits and committed worktree changes, not uncommitted ones", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const { issueHistoryBlobs } = yield* ZbanProjects.ZbanProjects;
    const base = yield* tempBase();
    const repo = path.join(base, "repo");
    const worktree = path.join(base, "worktree");
    yield* initRepo(repo);
    yield* writeFile(path.join(repo, ".zban", "app-a.md"), "base\n");
    yield* commitAll(repo, "base");
    const baseBlob = yield* hashObject(repo, ".zban/app-a.md");
    yield* runGit(repo, "worktree", "add", "--quiet", "-b", "feature", worktree);
    yield* writeFile(path.join(worktree, ".zban", "app-a.md"), "committed\n");
    const committedBlob = yield* hashObject(worktree, ".zban/app-a.md");
    yield* commitAll(worktree, "committed change");
    yield* writeFile(path.join(worktree, ".zban", "app-a.md"), "uncommitted\n");
    const uncommittedBlob = yield* hashObject(worktree, ".zban/app-a.md");

    const result = yield* issueHistoryBlobs({
      root: repo,
      requests: [
        { folder: repo, keys: ["app-a"] },
        { folder: worktree, keys: ["app-a"] },
      ],
    });
    expect(result.get(repo)?.get("app-a")).toEqual(new Set([baseBlob]));
    expect(result.get(worktree)?.get("app-a")).toEqual(new Set([baseBlob, committedBlob]));
    expect(result.get(worktree)?.get("app-a")?.has(uncommittedBlob)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it.effect("records both active and archived issue blobs across a move", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { issueHistoryBlobs } = yield* ZbanProjects.ZbanProjects;
    const base = yield* tempBase();
    const repo = path.join(base, "repo");
    yield* initRepo(repo);
    yield* writeFile(path.join(repo, ".zban", "app-a.md"), "active\n");
    yield* commitAll(repo, "active");
    const activeBlob = yield* hashObject(repo, ".zban/app-a.md");
    yield* fileSystem.makeDirectory(path.join(repo, ".zban", "archive"), { recursive: true });
    yield* runGit(repo, "mv", ".zban/app-a.md", ".zban/archive/app-a.md");
    const archiveBlob = yield* hashObject(repo, ".zban/archive/app-a.md");
    yield* commitAll(repo, "archive");

    const result = yield* issueHistoryBlobs({
      root: repo,
      requests: [{ folder: repo, keys: ["APP-A"] }],
    });
    expect(result).toEqual(
      new Map([[repo, new Map([["app-a", new Set([activeBlob, archiveBlob])]])]]),
    );
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it.effect("keeps squash merge and intermediate worktree histories apart", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const { issueHistoryBlobs } = yield* ZbanProjects.ZbanProjects;
    const base = yield* tempBase();
    const repo = path.join(base, "repo");
    const feature = path.join(base, "feature");
    const old = path.join(base, "old");
    yield* initRepo(repo);
    yield* writeFile(path.join(repo, ".zban", "app-a.md"), "base\n");
    yield* commitAll(repo, "base");
    const baseBlob = yield* hashObject(repo, ".zban/app-a.md");
    yield* runGit(repo, "worktree", "add", "--quiet", "-b", "feature", feature);
    yield* writeFile(path.join(feature, ".zban", "app-a.md"), "intermediate\n");
    yield* commitAll(feature, "intermediate");
    const intermediateBlob = yield* hashObject(feature, ".zban/app-a.md");
    yield* runGit(repo, "worktree", "add", "--quiet", "--detach", old, "feature");
    yield* writeFile(path.join(feature, ".zban", "app-a.md"), "final\n");
    const squashedBlob = yield* hashObject(feature, ".zban/app-a.md");
    yield* commitAll(feature, "final");
    yield* runGit(repo, "merge", "--squash", "feature");
    yield* runGit(repo, "commit", "--quiet", "-m", "squash");

    const result = yield* issueHistoryBlobs({
      root: repo,
      requests: [
        { folder: repo, keys: ["app-a"] },
        { folder: old, keys: ["app-a"] },
      ],
    });
    const mainBlobs = result.get(repo)?.get("app-a");
    const oldBlobs = result.get(old)?.get("app-a");
    expect(mainBlobs).toEqual(new Set([baseBlob, squashedBlob]));
    expect(mainBlobs?.has(intermediateBlob)).toBe(false);
    expect(oldBlobs).toEqual(new Set([baseBlob, intermediateBlob]));
    expect(oldBlobs?.has(squashedBlob)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it.effect(
  "records the resolved blob and update time of a conflicted merge without stamping unrelated merges",
  () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { issueHistoryBlobs, issueUpdateTimes } = yield* ZbanProjects.ZbanProjects;
      const base = yield* tempBase();
      const repo = path.join(base, "repo");
      const other = path.join(base, "other");
      const upstream = path.join(base, "upstream");
      yield* initRepo(repo);
      yield* writeFile(path.join(repo, ".zban", "app-a.md"), "base\n");
      yield* writeFile(path.join(repo, ".zban", "app-b.md"), "untouched\n");
      yield* commitAll(repo, "base", "2026-12-01T10:00:00Z");
      const baseBlob = yield* hashObject(repo, ".zban/app-a.md");
      yield* runGit(repo, "worktree", "add", "--quiet", "-b", "other", other);
      yield* writeFile(path.join(other, ".zban", "app-a.md"), "other\n");
      const otherBlob = yield* hashObject(other, ".zban/app-a.md");
      yield* commitAll(other, "other", "2026-12-02T10:00:00Z");
      yield* writeFile(path.join(repo, ".zban", "app-a.md"), "main\n");
      const mainBlob = yield* hashObject(repo, ".zban/app-a.md");
      yield* commitAll(repo, "main", "2026-12-03T10:00:00Z");
      const merge = yield* runGitRaw(repo, ["merge", "other"], { allowNonZeroExit: true });
      expect(merge.exitCode).not.toBe(0);
      yield* writeFile(path.join(repo, ".zban", "app-a.md"), "resolved\n");
      const resolvedBlob = yield* hashObject(repo, ".zban/app-a.md");
      yield* commitAll(repo, "merge other", "2026-12-05T10:00:00Z");
      // An unrelated branch merge that never touched .zban/ must not stamp app-a or app-b.
      yield* runGit(
        repo,
        "worktree",
        "add",
        "--quiet",
        "--orphan",
        "-b",
        "upstream-sync",
        upstream,
      );
      yield* writeFile(path.join(upstream, "README.md"), "upstream\n");
      yield* commitAll(upstream, "upstream commit", "2026-12-06T10:00:00Z");
      yield* runGitRaw(
        repo,
        ["merge", "--allow-unrelated-histories", "--no-edit", "upstream-sync"],
        {
          env: {
            ...process.env,
            GIT_AUTHOR_DATE: "2026-12-07T10:00:00Z",
            GIT_COMMITTER_DATE: "2026-12-07T10:00:00Z",
          },
        },
      );

      const result = yield* issueHistoryBlobs({
        root: repo,
        requests: [{ folder: repo, keys: ["app-a"] }],
      });
      expect(result.get(repo)?.get("app-a")).toEqual(
        new Set([baseBlob, mainBlob, otherBlob, resolvedBlob]),
      );
      const times = yield* issueUpdateTimes({ root: repo, folders: [repo] });
      expect(times.get(repo)?.get("app-a")).toBe("2026-12-05T10:00:00.000Z");
      expect(times.get(repo)?.get("app-b")).toBe("2026-12-01T10:00:00.000Z");
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it.effect("keys subdirectory and symlinked projects by the caller's folder path", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { issueHistoryBlobs } = yield* ZbanProjects.ZbanProjects;
    const base = yield* tempBase();
    const repo = path.join(base, "repo");
    const app = path.join(repo, "app");
    const link = path.join(base, "link");
    yield* initRepo(repo);
    yield* writeFile(path.join(repo, ".zban", "root-issue.md"), "root\n");
    yield* writeFile(path.join(app, ".zban", "app-issue.md"), "app\n");
    yield* commitAll(repo, "issues");
    const rootBlob = yield* hashObject(repo, ".zban/root-issue.md");
    const appBlob = yield* hashObject(repo, "app/.zban/app-issue.md");
    yield* fileSystem.symlink(repo, link);

    const subdir = yield* issueHistoryBlobs({
      root: app,
      requests: [{ folder: app, keys: ["app-issue"] }],
    });
    expect(subdir).toEqual(new Map([[app, new Map([["app-issue", new Set([appBlob])]])]]));

    const linked = yield* issueHistoryBlobs({
      root: link,
      requests: [{ folder: link, keys: ["root-issue"] }],
    });
    expect(linked).toEqual(new Map([[link, new Map([["root-issue", new Set([rootBlob])]])]]));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it.effect("keeps verified folders with empty history and omits non-git or rogue folders", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { issueHistoryBlobs } = yield* ZbanProjects.ZbanProjects;
    const base = yield* tempBase();
    const repo = path.join(base, "repo");
    const verified = path.join(base, "verified");
    const rogue = path.join(base, "rogue");
    yield* initRepo(repo);
    yield* writeFile(path.join(repo, "file"), "base\n");
    yield* commitAll(repo, "base");
    yield* runGit(repo, "worktree", "add", "--quiet", "--detach", verified);
    yield* writeFile(path.join(verified, ".zban", "new-issue.md"), "untracked\n");
    yield* runGit(repo, "worktree", "add", "--quiet", "--detach", rogue);
    yield* runGit(repo, "worktree", "lock", rogue);
    yield* fileSystem.remove(rogue, { recursive: true });
    yield* initRepo(rogue);
    yield* writeFile(path.join(rogue, ".zban", "app-a.md"), "rogue\n");
    yield* commitAll(rogue, "rogue");

    const untracked = yield* issueHistoryBlobs({
      root: repo,
      requests: [{ folder: verified, keys: ["new-issue"] }],
    });
    expect(untracked.has(verified)).toBe(true);
    expect(untracked.get(verified)?.size).toBe(0);

    const mixed = yield* issueHistoryBlobs({
      root: repo,
      requests: [
        { folder: verified, keys: ["new-issue"] },
        { folder: rogue, keys: ["app-a"] },
      ],
    });
    expect(mixed.has(verified)).toBe(true);
    expect(mixed.has(rogue)).toBe(false);

    const unborn = path.join(base, "unborn");
    yield* initRepo(unborn);
    yield* writeFile(path.join(unborn, ".zban", "new-issue.md"), "unborn\n");
    const unbornResult = yield* issueHistoryBlobs({
      root: unborn,
      requests: [{ folder: unborn, keys: ["new-issue"] }],
    });
    expect(unbornResult.has(unborn)).toBe(true);
    expect(unbornResult.get(unborn)?.size).toBe(0);

    const plain = path.join(base, "plain");
    yield* fileSystem.makeDirectory(plain, { recursive: true });
    const plainResult = yield* issueHistoryBlobs({
      root: plain,
      requests: [{ folder: plain, keys: ["new-issue"] }],
    });
    expect(plainResult.size).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it.effect("returns 64-char blob hashes for SHA-256 git repositories", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const { issueHistoryBlobs } = yield* ZbanProjects.ZbanProjects;
    const base = yield* tempBase();
    const repo = path.join(base, "sha256-repo");
    const worktree = path.join(base, "sha256-wt");
    yield* writeFile(path.join(repo, ".zban", "app-a.md"), "base\n");
    yield* runGit(repo, "init", "--quiet", "--object-format=sha256", "-b", "main");
    yield* commitAll(repo, "base");
    const baseBlob = yield* hashObject(repo, ".zban/app-a.md");
    expect(baseBlob).toHaveLength(64);
    yield* runGit(repo, "worktree", "add", "--quiet", "-b", "feature", worktree);
    yield* writeFile(path.join(worktree, ".zban", "app-a.md"), "updated\n");
    yield* commitAll(worktree, "updated");
    const updatedBlob = yield* hashObject(worktree, ".zban/app-a.md");

    const result = yield* issueHistoryBlobs({
      root: repo,
      requests: [
        { folder: repo, keys: ["app-a"] },
        { folder: worktree, keys: ["app-a"] },
      ],
    });
    expect(result.get(repo)?.get("app-a")).toEqual(new Set([baseBlob]));
    expect(result.get(worktree)?.get("app-a")).toEqual(new Set([baseBlob, updatedBlob]));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
it.effect(
  "uses commit times for clean issues and file mtimes for modified or untracked issues",
  () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { issueUpdateTimes } = yield* ZbanProjects.ZbanProjects;
      const base = yield* tempBase();
      const repo = path.join(base, "repo");
      const committedAt = "2024-01-02T03:04:05Z";
      const committedIso = "2024-01-02T03:04:05.000Z";
      yield* initRepo(repo);
      yield* writeFile(path.join(repo, ".zban", "clean.md"), "clean\n");
      yield* writeFile(path.join(repo, ".zban", "modified.md"), "base\n");
      yield* commitAll(repo, "base", committedAt);
      yield* setFileMtime(path.join(repo, ".zban", "clean.md"), "2035-01-01T00:00:00Z");
      yield* writeFile(path.join(repo, ".zban", "modified.md"), "changed\n");
      yield* setFileMtime(path.join(repo, ".zban", "modified.md"), "2024-06-07T08:09:10Z");
      yield* writeFile(path.join(repo, ".zban", "untracked.md"), "new\n");
      yield* setFileMtime(path.join(repo, ".zban", "untracked.md"), "2024-07-08T09:10:11Z");

      const result = yield* issueUpdateTimes({ root: repo, folders: [repo] });
      expect(result).toEqual(
        new Map([
          [
            repo,
            new Map([
              ["clean", committedIso],
              ["modified", "2024-06-07T08:09:10.000Z"],
              ["untracked", "2024-07-08T09:10:11.000Z"],
            ]),
          ],
        ]),
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
it.effect("uses the archive commit time after an issue moves to archive", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { issueUpdateTimes } = yield* ZbanProjects.ZbanProjects;
    const base = yield* tempBase();
    const repo = path.join(base, "repo");
    yield* initRepo(repo);
    yield* writeFile(path.join(repo, ".zban", "app-a.md"), "active\n");
    yield* commitAll(repo, "active", "2024-02-03T04:05:06Z");
    yield* fileSystem.makeDirectory(path.join(repo, ".zban", "archive"), { recursive: true });
    yield* runGit(repo, "mv", ".zban/app-a.md", ".zban/archive/app-a.md");
    yield* commitAll(repo, "archive", "2024-08-09T10:11:12Z");
    yield* setFileMtime(path.join(repo, ".zban", "archive", "app-a.md"), "2035-01-01T00:00:00Z");

    const result = yield* issueUpdateTimes({ root: repo, folders: [repo] });
    expect(result).toEqual(new Map([[repo, new Map([["app-a", "2024-08-09T10:11:12.000Z"]])]]));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
it.effect(
  "reads update times in a subdirectory project and omits rogue or unregistered folders",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { issueUpdateTimes } = yield* ZbanProjects.ZbanProjects;
      const base = yield* tempBase();
      const repo = path.join(base, "repo");
      const sub = path.join(repo, "sub");
      const rogue = path.join(base, "rogue");
      const plain = path.join(base, "plain");
      yield* initRepo(repo);
      yield* writeFile(path.join(repo, ".zban", "root-issue.md"), "root\n");
      yield* writeFile(path.join(sub, ".zban", "sub-issue.md"), "sub\n");
      yield* commitAll(repo, "issues", "2024-03-04T05:06:07Z");
      yield* runGit(repo, "worktree", "add", "--quiet", "--detach", rogue);
      yield* runGit(repo, "worktree", "lock", rogue);
      yield* fileSystem.remove(rogue, { recursive: true });
      yield* initRepo(rogue);
      yield* writeFile(path.join(rogue, ".zban", "rogue-issue.md"), "rogue\n");
      yield* commitAll(rogue, "rogue", "2024-09-10T11:12:13Z");
      yield* fileSystem.makeDirectory(path.join(plain, ".zban"), { recursive: true });
      yield* writeFile(path.join(plain, ".zban", "plain-issue.md"), "plain\n");

      const subResult = yield* issueUpdateTimes({ root: sub, folders: [sub] });
      expect(subResult).toEqual(
        new Map([[sub, new Map([["sub-issue", "2024-03-04T05:06:07.000Z"]])]]),
      );

      const mixed = yield* issueUpdateTimes({ root: repo, folders: [repo, rogue, plain] });
      expect(mixed).toEqual(
        new Map([[repo, new Map([["root-issue", "2024-03-04T05:06:07.000Z"]])]]),
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

// @mara verifies ADR-5
it.effect("reads the same folder in the project's other worktrees, and in no other checkout", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const git = yield* GitVcsDriver.GitVcsDriver;
    const { worktrees } = yield* ZbanProjects.ZbanProjects;
    const base = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-projects-" }),
    );
    const repository = path.join(base, "repository");
    const run = (cwd: string, ...args: string[]) =>
      git.execute({
        operation: "zban-projects-test",
        cwd,
        args: ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      });
    const initialize = Effect.fnUntraced(function* (folder: string) {
      yield* fileSystem.makeDirectory(path.join(folder, "app"), { recursive: true });
      yield* fileSystem.writeFileString(path.join(folder, "app", "file"), "");
      yield* run(folder, "init", "--quiet");
      yield* run(folder, "add", ".");
      yield* run(folder, "commit", "--quiet", "-m", "first");
    });
    yield* initialize(repository);
    // One lies inside the project's own checkout, one becomes another repository's checkout, and
    // one holds a link out of it in place of the folder.
    const [nested, beside, replaced, linked] = [
      path.join(repository, "nested"),
      path.join(base, "beside"),
      path.join(base, "replaced"),
      path.join(base, "linked"),
    ];
    for (const folder of [nested, beside, replaced, linked])
      yield* run(repository, "worktree", "add", "--quiet", "--detach", folder);
    yield* run(repository, "worktree", "lock", replaced);
    yield* fileSystem.remove(replaced, { recursive: true });
    yield* initialize(replaced);
    yield* fileSystem.remove(path.join(linked, "app"), { recursive: true });
    yield* fileSystem.symlink(path.join(replaced, "app"), path.join(linked, "app"));

    const all = () => Effect.succeed(true);
    const apps = (...folders: string[]) => folders.map((folder) => path.join(folder, "app"));
    expect((yield* worktrees(path.join(repository, "app"), all)).toSorted()).toEqual(
      apps(beside, nested),
    );
    expect((yield* worktrees(path.join(nested, "app"), all)).toSorted()).toEqual(
      apps(beside, repository),
    );
    expect(yield* worktrees(repository, (folder) => Effect.succeed(folder === beside))).toEqual([
      beside,
    ]);
    expect(yield* worktrees(base, all)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
it.effect("binds a project to its own .zban/ folder until Settings holds a choice", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sql = yield* SqlClient.SqlClient;
    const bindings = yield* IssueTrackerBindings.IssueTrackerBindingsRepository;
    const base = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-projects-" });
    const at = "2026-12-01T10:00:00Z";
    for (const id of ["own", "chosen", "plain"]) {
      const root = path.join(base, id);
      yield* fileSystem.makeDirectory(path.join(root, ".zban"), { recursive: true });
      if (id !== "plain")
        yield* fileSystem.writeFileString(path.join(root, ".zban", "config.toml"), "");
      yield* sql`INSERT INTO projection_projects ${sql.insert({
        project_id: id,
        title: id,
        workspace_root: root,
        scripts_json: "[]",
        created_at: at,
        updated_at: at,
      })}`;
    }
    const own = { tracker: IssueTrackerKind.make("zban"), scope: path.join(base, "own") };
    const choice = { tracker: IssueTrackerKind.make("linear"), scope: "ENG" };
    const projectId = "chosen" as ProjectId;
    yield* bindings.set({ projectId, binding: choice, updatedAt: at });
    expect(Object.fromEntries(yield* bindings.list())).toEqual({ own, chosen: choice });
    expect(Object.fromEntries(yield* bindings.list("own" as ProjectId))).toEqual({ own });
    yield* bindings.set({ projectId, binding: null, updatedAt: at });
    expect((yield* bindings.list(projectId)).get(projectId)).toEqual({
      ...own,
      scope: path.join(base, "chosen"),
    });
  }).pipe(Effect.scoped, Effect.provide(layer)),
);
