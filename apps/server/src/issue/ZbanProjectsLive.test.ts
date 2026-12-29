import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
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
