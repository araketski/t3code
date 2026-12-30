// oxlint-disable-next-line effecttsgo/node-builtin-import -- Drives real git repositories in the integration tests.
import * as NodeChildProcess from "node:child_process";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { StandaloneIssueTrackerApi } from "@t3tools/source-control-core/server/IssueTracker";

import * as ZbanIssueTracker from "./ZbanIssueTracker.ts";
import * as ZbanProjects from "./ZbanProjects.ts";
import * as ZbanThreads from "./ZbanThreads.ts";

const issue = (title: string, status: string, tags: string) => `---
title: ${title}
status: ${status}
type: bug
tags: [${tags}]
created_at: 2026-12-01T10:00:00Z
${status === "done" ? "closed_at: 2026-12-02T10:00:00Z\n" : ""}---

Body of ${title}.
`;

interface TestLink {
  readonly worktreePath: string | null;
  readonly run?: "active" | "completed";
  readonly role?: string | null;
  readonly model?: string;
}

const TEST_GIT_CONFIG = [
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@example.com",
  "-c",
  "commit.gpgsign=false",
] as const;

const git = (cwd: string, args: ReadonlyArray<string>): string =>
  NodeChildProcess.execFileSync("git", [...TEST_GIT_CONFIG, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

const writeText = (file: string, contents: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
    yield* fileSystem.writeFileString(file, contents);
  });

const commitAll = (cwd: string, message: string) => {
  git(cwd, ["add", "-A"]);
  git(cwd, ["commit", "--quiet", "-m", message]);
};

const initTestRepo = (
  root: string,
  files: ReadonlyArray<{ readonly path: string; readonly title: string; readonly status?: string }>,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    yield* writeText(
      path.join(root, ".zban", "config.toml"),
      'format_version = 1\nprefix = "app"\n',
    );
    for (const file of files) {
      yield* writeText(path.join(root, file.path), issue(file.title, file.status ?? "todo", "bug"));
    }
    git(root, ["init", "--quiet", "-b", "main"]);
    commitAll(root, "base");
  });

const testWorktreeFolders = (repo: string): ReadonlyArray<string> =>
  git(repo, ["worktree", "list", "--porcelain"])
    .trim()
    .split("\n\n")
    .flatMap((block) => {
      const lines = block.split("\n");
      if (lines.some((line) => line === "bare" || line.startsWith("prunable"))) return [];
      const line = lines.find((candidate) => candidate.startsWith("worktree "));
      return line === undefined ? [] : [line.slice("worktree ".length)];
    });

const testIssueHistoryBlobs = (input: {
  readonly root: string;
  readonly requests: ReadonlyArray<{
    readonly folder: string;
    readonly keys: ReadonlyArray<string>;
  }>;
}): ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>> => {
  const result = new Map<string, ReadonlyMap<string, ReadonlySet<string>>>();
  for (const request of input.requests) {
    const keys = [...new Set(request.keys.map((key) => key.toLowerCase()))];
    const pathspecs = keys.flatMap((key) => [`.zban/${key}.md`, `.zban/archive/${key}.md`]);
    let output: string;
    try {
      output = git(request.folder, [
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
        "HEAD",
        "--",
        ...pathspecs,
      ]);
    } catch {
      continue;
    }
    const blobs = new Map<string, Set<string>>();
    const tokens = output.split("\0");
    for (let index = 0; index + 1 < tokens.length; index += 2) {
      const meta = tokens[index];
      const file = tokens[index + 1];
      if (meta === undefined || file === undefined || !meta.startsWith(":")) continue;
      const parts = meta.slice(1).split(" ");
      if (!file.startsWith(".zban/")) continue;
      const rest = file.slice(".zban/".length);
      const name = rest.startsWith("archive/") ? rest.slice("archive/".length) : rest;
      if (name.includes("/") || !name.endsWith(".md")) continue;
      const key = name.slice(0, -3).toLowerCase();
      if (!keys.includes(key)) continue;
      let set = blobs.get(key);
      for (const sha of [parts[2], parts[3]]) {
        if (sha === undefined || sha === "" || /^0+$/.test(sha)) continue;
        if (set === undefined) {
          set = new Set();
          blobs.set(key, set);
        }
        set.add(sha);
      }
    }
    const requested = new Map<string, ReadonlySet<string>>();
    for (const key of keys) {
      const set = blobs.get(key);
      if (set !== undefined && set.size > 0) requested.set(key, set);
    }
    result.set(request.folder, requested);
  }
  return result;
};

const makeTestProjects = (repo: string) => ({
  list: Effect.succeed([{ title: "Project", root: repo }]),
  worktrees: (
    root: string,
    holds: (folder: string) => Effect.Effect<boolean>,
  ): Effect.Effect<ReadonlyArray<string>> =>
    root === repo
      ? Effect.filter(
          testWorktreeFolders(repo).filter((folder) => folder !== repo),
          (folder) => holds(folder),
          { concurrency: 16 },
        )
      : Effect.succeed([]),
  issueHistoryBlobs: (input: {
    readonly root: string;
    readonly requests: ReadonlyArray<{
      readonly folder: string;
      readonly keys: ReadonlyArray<string>;
    }>;
  }) => Effect.sync(() => testIssueHistoryBlobs(input)),
});

const makeTestThreads = (repo: string, links: ReadonlyMap<string, ReadonlyArray<TestLink>>) => ({
  linkedTo: ({ scope, key }: { readonly scope: string; readonly key: string }) =>
    Effect.succeed(
      scope === repo
        ? (links.get(key) ?? []).map((link, index) => ({
            id: ThreadId.make(`${key}-${index}`),
            model: link.model ?? "claude-opus-5-6",
            linkedAt: "2026-12-01T10:00:00.000Z",
            role: link.role === undefined ? "implementation" : link.role,
            run: link.run ?? "active",
            worktreePath: link.worktreePath,
          }))
        : [],
    ),
  linkedWorktrees: ({
    scope,
    keys,
  }: {
    readonly scope: string;
    readonly keys?: ReadonlyArray<string>;
  }) => {
    if (scope !== repo) return Effect.succeed(new Map<string, ReadonlyArray<string>>());
    const wanted = keys === undefined ? undefined : new Set(keys.map((key) => key.toLowerCase()));
    const grouped = new Map<string, Set<string>>();
    for (const [key, linked] of links) {
      if (wanted !== undefined && !wanted.has(key.toLowerCase())) continue;
      for (const link of linked) {
        if (link.worktreePath === null) continue;
        let paths = grouped.get(key.toLowerCase());
        if (paths === undefined) {
          paths = new Set();
          grouped.set(key.toLowerCase(), paths);
        }
        paths.add(link.worktreePath);
      }
    }
    return Effect.succeed(new Map([...grouped].map(([key, paths]) => [key, [...paths]])));
  },
});

const makeTestTracker = (repo: string, links: ReadonlyMap<string, ReadonlyArray<TestLink>>) =>
  ZbanIssueTracker.make.pipe(
    Effect.provideService(ZbanProjects.ZbanProjects, makeTestProjects(repo)),
    Effect.provideService(ZbanThreads.ZbanThreads, makeTestThreads(repo, links)),
  );

const assertCurrentCopy = (
  tracker: StandaloneIssueTrackerApi,
  scope: string,
  expected: {
    readonly key: string;
    readonly title: string;
    readonly state: "open" | "closed";
    readonly search?: string;
    readonly assignees?: ReadonlyArray<string>;
  },
) =>
  Effect.gen(function* () {
    const at = { cwd: scope, host: "zban", scope };
    const key = expected.key.toUpperCase();
    const detail = yield* tracker.getIssue({ ...at, key });
    expect({ title: detail.title, category: detail.state.category }).toEqual({
      title: expected.title,
      category: expected.state,
    });
    if (expected.assignees !== undefined) {
      expect(detail.assignees.map(({ login }) => login)).toEqual(expected.assignees);
    }
    const summaries = yield* tracker.getIssueSummaries!({ ...at, keys: [key] });
    expect(summaries.map(({ title, state }) => ({ title, category: state.category }))).toEqual([
      { title: expected.title, category: expected.state },
    ]);
    for (const state of ["open", "closed", "all"] as const) {
      const page = yield* tracker.listIssues({
        ...at,
        involvement: "all",
        state,
        limit: 100,
        sort: "updated",
      });
      const listed = page.items.find(({ key: found }) => found === key);
      if (state === "all" || state === expected.state) {
        expect(listed).toMatchObject({
          title: expected.title,
          state: { category: expected.state },
        });
      } else {
        expect(listed).toBeUndefined();
      }
    }
    if (expected.search !== undefined) {
      const page = yield* tracker.listIssues({
        ...at,
        involvement: "all",
        state: "all",
        limit: 100,
        sort: "updated",
        query: expected.search,
      });
      expect(page.items.find(({ key: found }) => found === key)).toMatchObject({
        title: expected.title,
        state: { category: expected.state },
      });
    }
  });

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it.effect("reads the issues of T3 project folders, and of no other folder on the disk", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-" });
    const project = (name: string) =>
      Effect.gen(function* () {
        const folder = path.join(base, name, ".zban");
        yield* fileSystem.makeDirectory(path.join(folder, "archive"), { recursive: true });
        yield* fileSystem.writeFileString(
          path.join(folder, "config.toml"),
          'format_version = 1\nprefix = "app"\n',
        );
        yield* fileSystem.writeFileString(
          path.join(folder, "app-aaaaaa.md"),
          issue("Open one", "todo", "ui"),
        );
        yield* fileSystem.writeFileString(
          path.join(folder, "archive", "app-bbbbbb.md"),
          issue("Closed one", "done", ""),
        );
        return path.join(base, name);
      });
    const root = yield* project("app");
    const secret = yield* project("secret");
    // An issue filed on a branch, and later changed on a branch stacked on it.
    const branch = yield* project("branch");
    const stacked = yield* project("stacked");
    for (const [folder, title, changed] of [
      [stacked, "Branch one, changed", 2_000],
      [branch, "Branch one", 1_000],
    ] as const) {
      const file = path.join(folder, ".zban", "app-dddddd.md");
      yield* fileSystem.writeFileString(file, issue(title, "todo", ""));
      yield* fileSystem.utimes(file, changed, changed);
    }
    yield* fileSystem.writeFileString(
      path.join(branch, ".zban", "app-aaaaaa.md"),
      issue("Open one, changed on a branch", "in-progress", "ui"),
    );
    // Damaged in the project folder, and whole on a branch.
    yield* fileSystem.writeFileString(path.join(root, ".zban", "app-eeeeee.md"), "---\n");
    yield* fileSystem.writeFileString(
      path.join(branch, ".zban", "app-eeeeee.md"),
      issue("Whole on a branch", "todo", ""),
    );
    // Below a zban project without holding one: zban itself would search upward and read it.
    const nested = path.join(root, "nested");
    yield* fileSystem.makeDirectory(nested);

    const link = path.join(base, "link");
    yield* fileSystem.symlink(root, link);
    yield* project("cases/Case");
    const upper = path.join(base, "cases");

    const tracker = yield* ZbanIssueTracker.make.pipe(
      Effect.provideService(ZbanProjects.ZbanProjects, {
        worktrees: (folder, holds) =>
          Effect.filter(folder === root ? [branch, stacked] : [], holds),
        issueHistoryBlobs: () =>
          Effect.succeed(new Map<string, ReadonlyMap<string, ReadonlySet<string>>>()),
        list: Effect.succeed([
          { title: "App", root },
          { title: "Nested", root: nested },
          { title: "Link", root: link },
          { title: "Upper", root: `${upper}/Case` },
          { title: "Lower", root: `${upper}/case` },
        ]),
      }),
      Effect.provideService(ZbanThreads.ZbanThreads, {
        linkedTo: ({ scope, key }) =>
          Effect.succeed(
            scope === root && key === "app-aaaaaa"
              ? [
                  {
                    id: ThreadId.make("worker"),
                    model: "claude-opus-5-6",
                    linkedAt: "2026-12-01T10:00:00.000Z",
                    role: "implementation",
                    run: "active",
                    worktreePath: null,
                  },
                ]
              : [],
          ),
        linkedWorktrees: () => Effect.succeed(new Map<string, ReadonlyArray<string>>()),
      }),
    );
    const at = (scope: string) => ({ cwd: scope, host: "zban", scope });

    expect((yield* tracker.probeCredential({ token: "", fields: {} })).scopes).toEqual([
      { key: root, name: "App" },
      { key: link, name: "Link" },
    ]);
    const list = (
      state: "open" | "all",
      filter: { readonly labels?: ReadonlyArray<string>; readonly query?: string } = {},
    ) =>
      tracker
        .listIssues({
          ...at(root),
          involvement: "all",
          state,
          limit: 1,
          sort: "updated",
          ...filter,
        })
        .pipe(Effect.map(({ items }) => items.map(({ displayKey }) => displayKey)));
    expect(yield* list("open")).toEqual(["app-aaaaaa"]);
    // The newest issue lacks the label.
    expect(yield* list("all", { labels: ["ui"] })).toEqual(["app-aaaaaa"]);
    // No title or body holds the key.
    expect(yield* list("all", { query: "APP-bbbbbb" })).toEqual(["app-bbbbbb"]);
    expect(yield* list("open", { query: "app-bbbbbb" })).toEqual([]);
    // Both issues share a creation time, and each page holds one.
    const page = (cursor?: string) =>
      tracker.listIssues({
        ...at(root),
        involvement: "all",
        state: "all",
        limit: 1,
        sort: "updated",
        labels: ["bug"],
        cursor,
      });
    const first = yield* page();
    const second = yield* page(first.nextCursor!);
    expect([...first.items, ...second.items].map(({ displayKey }) => displayKey)).toEqual([
      "app-bbbbbb",
      "app-aaaaaa",
    ]);
    expect(second.nextCursor).toBeNull();

    // Agents' keys arrive in upper case, and a closed issue sits in the archive.
    const closed = yield* tracker.getIssue({ ...at(root), key: "APP-BBBBBB" });
    expect(closed).toMatchObject({
      title: "Closed one",
      state: { category: "closed", name: "done", closeReason: "completed" },
    });
    expect(closed.body).toContain("Body of Closed one.");
    expect(tracker.parseIssueUrl(new URL(closed.url))).toMatchObject({
      scope: root,
      key: "APP-BBBBBB",
    });
    expect(yield* Effect.flip(tracker.getIssue({ ...at(root), key: "APP-CCCCCC" }))).toMatchObject({
      reason: "not-found",
    });

    expect(yield* tracker.getIssue({ ...at(root), key: "APP-AAAAAA" })).toMatchObject({
      assignees: [{ login: "Claude Opus 5.6" }],
      comments: [{ id: "worker" }],
    });

    // An issue that only worktrees hold is found by key, and linked where the merge will put it.
    const unmerged = yield* tracker.getIssue({ ...at(root), key: "APP-DDDDDD" });
    expect(unmerged.title).toBe("Branch one, changed");
    expect(tracker.parseIssueUrl(new URL(unmerged.url))).toMatchObject({ scope: root });
    expect(yield* list("open", { query: "app-dddddd" })).toEqual(["app-dddddd"]);
    expect(yield* list("open", { query: "app-eeeeee" })).toEqual([]);
    expect(yield* Effect.flip(tracker.getIssue({ ...at(root), key: "APP-EEEEEE" }))).toMatchObject({
      reason: "failed",
    });
    const summaries = yield* tracker.getIssueSummaries!({
      ...at(root),
      keys: ["APP-AAAAAA", "APP-CCCCCC", "APP-DDDDDD", "app-dddddd"],
    });
    expect(summaries.map(({ title }) => title)).toEqual(["Open one", "Branch one, changed"]);

    // A project behind a symlink reads the links it hands out.
    const linked = yield* tracker.getIssue({ ...at(link), key: "APP-AAAAAA" });
    expect(tracker.parseIssueUrl(new URL(linked.url))).toMatchObject({ scope: link });

    for (const scope of [secret, nested, `${upper}/Case`]) {
      expect(
        yield* Effect.flip(tracker.getIssue({ ...at(scope), key: "APP-AAAAAA" })),
      ).toMatchObject({ detail: expect.stringContaining(`${scope} is not a T3 project`) });
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies REQ-ZBAN-ACTIVITY
// @mara verifies ADR-5
it.effect(
  "shows committed and uncommitted linked worktree copies until the project folder closes",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-git-linked-" }),
      );
      const repo = path.join(base, "repo");
      const worktree = path.join(base, "worktree");
      yield* initTestRepo(repo, [{ path: ".zban/app-aaaaaa.md", title: "Base copy" }]);
      git(repo, ["worktree", "add", "--quiet", "-b", "feature", worktree]);
      yield* writeText(
        path.join(worktree, ".zban", "app-aaaaaa.md"),
        issue("Worktree committed", "in-progress", "bug"),
      );
      commitAll(worktree, "committed change");
      const links = new Map<string, ReadonlyArray<TestLink>>([
        ["app-aaaaaa", [{ worktreePath: worktree, run: "active" }]],
      ]);
      const tracker = yield* makeTestTracker(repo, links);
      yield* assertCurrentCopy(tracker, repo, {
        key: "app-aaaaaa",
        title: "Worktree committed",
        state: "open",
        search: "Worktree committed",
        assignees: ["Claude Opus 5.6"],
      });

      yield* fileSystem.remove(path.join(worktree, ".zban", "app-aaaaaa.md"));
      yield* writeText(
        path.join(worktree, ".zban", "archive", "app-aaaaaa.md"),
        issue("Archived in worktree", "done", "bug"),
      );
      yield* assertCurrentCopy(tracker, repo, {
        key: "app-aaaaaa",
        title: "Archived in worktree",
        state: "closed",
        search: "Archived",
        assignees: ["Claude Opus 5.6"],
      });

      yield* fileSystem.remove(path.join(repo, ".zban", "app-aaaaaa.md"));
      yield* writeText(
        path.join(repo, ".zban", "archive", "app-aaaaaa.md"),
        issue("Archived in worktree", "done", "bug"),
      );
      commitAll(repo, "archive in project");
      yield* assertCurrentCopy(tracker, repo, {
        key: "app-aaaaaa",
        title: "Archived in worktree",
        state: "closed",
        search: "Archived",
        assignees: [],
      });

      const closedFollowup = path.join(base, "closed-followup");
      git(repo, ["worktree", "add", "--quiet", "-b", "closed-followup", closedFollowup]);
      yield* writeText(
        path.join(closedFollowup, ".zban", "archive", "app-aaaaaa.md"),
        issue("Archived followup", "done", "bug"),
      );
      const closedFollowupTracker = yield* makeTestTracker(
        repo,
        new Map([["app-aaaaaa", [{ worktreePath: closedFollowup, run: "active" }]]]),
      );
      yield* assertCurrentCopy(closedFollowupTracker, repo, {
        key: "app-aaaaaa",
        title: "Archived followup",
        state: "closed",
        search: "Archived followup",
        assignees: [],
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies REQ-ZBAN-ACTIVITY
// @mara verifies ADR-5
it.effect("keeps the project folder copy when linked worktrees are stale or diverge", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-git-history-" }),
    );
    const repo = path.join(base, "repo");
    yield* initTestRepo(repo, [
      { path: ".zban/app-aaaaaa.md", title: "Base stale" },
      { path: ".zban/app-bbbbbb.md", title: "Base squash" },
      { path: ".zban/app-cccccc.md", title: "Base diverged" },
      { path: ".zban/app-dddddd.md", title: "Base parallel" },
    ]);
    const stale = path.join(base, "stale");
    git(repo, ["worktree", "add", "--quiet", "-b", "stale-wt", stale]);
    yield* writeText(
      path.join(repo, ".zban", "app-aaaaaa.md"),
      issue("Main advances", "in-progress", "bug"),
    );
    commitAll(repo, "main advances aaaa");

    const squash = path.join(base, "squash");
    const staleMiddle = path.join(base, "stale-middle");
    git(repo, ["worktree", "add", "--quiet", "-b", "squash", squash]);
    yield* writeText(
      path.join(squash, ".zban", "app-bbbbbb.md"),
      issue("Squash intermediate", "todo", "bug"),
    );
    commitAll(squash, "intermediate");
    const middle = git(squash, ["rev-parse", "HEAD"]).trim();
    yield* writeText(
      path.join(squash, ".zban", "app-bbbbbb.md"),
      issue("Squashed final", "in-progress", "bug"),
    );
    commitAll(squash, "final");
    git(repo, ["worktree", "add", "--quiet", "--detach", staleMiddle, middle]);
    git(repo, ["merge", "--squash", "squash"]);
    git(repo, ["commit", "--quiet", "-m", "squash bbbb"]);

    const diverged = path.join(base, "diverged");
    git(repo, ["worktree", "add", "--quiet", "-b", "diverged", diverged]);
    yield* writeText(
      path.join(diverged, ".zban", "app-cccccc.md"),
      issue("Branch diverged", "in-progress", "bug"),
    );
    commitAll(diverged, "branch diverges");
    yield* writeText(
      path.join(repo, ".zban", "app-cccccc.md"),
      issue("Main diverged", "in-progress", "bug"),
    );
    commitAll(repo, "main diverges");

    const parallelA = path.join(base, "parallel-a");
    const parallelB = path.join(base, "parallel-b");
    git(repo, ["worktree", "add", "--quiet", "-b", "parallel-a", parallelA]);
    git(repo, ["worktree", "add", "--quiet", "-b", "parallel-b", parallelB, "main"]);
    yield* writeText(
      path.join(parallelA, ".zban", "app-dddddd.md"),
      issue("Parallel A", "in-progress", "bug"),
    );
    commitAll(parallelA, "parallel a");
    yield* writeText(
      path.join(parallelB, ".zban", "app-dddddd.md"),
      issue("Parallel B", "in-progress", "bug"),
    );
    commitAll(parallelB, "parallel b");

    const links = new Map<string, ReadonlyArray<TestLink>>([
      ["app-aaaaaa", [{ worktreePath: stale, run: "active" }]],
      ["app-bbbbbb", [{ worktreePath: staleMiddle, run: "active" }]],
      ["app-cccccc", [{ worktreePath: diverged, run: "active" }]],
      [
        "app-dddddd",
        [
          { worktreePath: parallelA, run: "active" },
          { worktreePath: parallelB, run: "active" },
        ],
      ],
    ]);
    const tracker = yield* makeTestTracker(repo, links);
    yield* assertCurrentCopy(tracker, repo, {
      key: "app-aaaaaa",
      title: "Main advances",
      state: "open",
      search: "Main advances",
    });
    yield* assertCurrentCopy(tracker, repo, {
      key: "app-bbbbbb",
      title: "Squashed final",
      state: "open",
      search: "Squashed final",
    });
    yield* assertCurrentCopy(tracker, repo, {
      key: "app-cccccc",
      title: "Main diverged",
      state: "open",
      search: "Main diverged",
    });
    yield* assertCurrentCopy(tracker, repo, {
      key: "app-dddddd",
      title: "Base parallel",
      state: "open",
      search: "Base parallel",
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies REQ-ZBAN-ACTIVITY
// @mara verifies ADR-5
it.effect("keeps the project folder copy when a linked worktree is gone from disk", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-git-gone-" }),
    );
    const repo = path.join(base, "repo");
    const worktree = path.join(base, "worktree");
    yield* initTestRepo(repo, [{ path: ".zban/app-aaaaaa.md", title: "Base deleted" }]);
    git(repo, ["worktree", "add", "--quiet", "-b", "feature", worktree]);
    yield* writeText(
      path.join(worktree, ".zban", "app-aaaaaa.md"),
      issue("Worktree changed", "in-progress", "bug"),
    );
    commitAll(worktree, "worktree change");
    yield* fileSystem.remove(worktree, { recursive: true });
    const links = new Map<string, ReadonlyArray<TestLink>>([
      ["app-aaaaaa", [{ worktreePath: worktree, run: "active" }]],
    ]);
    const tracker = yield* makeTestTracker(repo, links);
    yield* assertCurrentCopy(tracker, repo, {
      key: "app-aaaaaa",
      title: "Base deleted",
      state: "open",
      search: "Base deleted",
      assignees: ["Claude Opus 5.6"],
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies REQ-ZBAN-ACTIVITY
// @mara verifies ADR-5
it.effect("never reads a linked worktree path outside the project worktrees", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-git-rogue-" }),
    );
    const repo = path.join(base, "repo");
    yield* initTestRepo(repo, [{ path: ".zban/app-aaaaaa.md", title: "Base rogue" }]);
    const rogue = path.join(base, "rogue");
    yield* initTestRepo(rogue, [{ path: ".zban/app-aaaaaa.md", title: "Base rogue" }]);
    yield* writeText(
      path.join(rogue, ".zban", "app-aaaaaa.md"),
      issue("Rogue newer", "in-progress", "bug"),
    );
    yield* writeText(
      path.join(rogue, ".zban", "app-bbbbbb.md"),
      issue("Rogue only", "todo", "bug"),
    );
    commitAll(rogue, "rogue changes");
    const links = new Map<string, ReadonlyArray<TestLink>>([
      ["app-aaaaaa", [{ worktreePath: rogue, run: "active" }]],
      ["app-bbbbbb", [{ worktreePath: rogue, run: "active" }]],
    ]);
    const tracker = yield* makeTestTracker(repo, links);
    yield* assertCurrentCopy(tracker, repo, {
      key: "app-aaaaaa",
      title: "Base rogue",
      state: "open",
      search: "Base rogue",
      assignees: ["Claude Opus 5.6"],
    });
    const at = { cwd: repo, host: "zban", scope: repo };
    expect(yield* Effect.flip(tracker.getIssue({ ...at, key: "APP-BBBBBB" }))).toMatchObject({
      reason: "not-found",
    });
    expect(yield* tracker.getIssueSummaries!({ ...at, keys: ["APP-BBBBBB"] })).toEqual([]);
    const listed = yield* tracker.listIssues({
      ...at,
      involvement: "all",
      state: "all",
      limit: 100,
      sort: "updated",
    });
    expect(listed.items.some(({ key }) => key === "APP-BBBBBB")).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies REQ-ZBAN-ACTIVITY
// @mara verifies ADR-5
it.effect("picks the newer stacked worktree by history and keeps missing-issue assignees", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-zban-git-stacked-" }),
    );
    const repo = path.join(base, "repo");
    const older = path.join(base, "older");
    const newer = path.join(base, "newer");
    yield* initTestRepo(repo, []);
    git(repo, ["worktree", "add", "--quiet", "-b", "older", older]);
    yield* writeText(
      path.join(older, ".zban", "app-aaaaaa.md"),
      issue("Older copy", "todo", "bug"),
    );
    commitAll(older, "older copy");
    git(repo, ["worktree", "add", "--quiet", "-b", "newer", newer, "older"]);
    yield* fileSystem.remove(path.join(newer, ".zban", "app-aaaaaa.md"));
    yield* writeText(
      path.join(newer, ".zban", "archive", "app-aaaaaa.md"),
      issue("Newer done", "done", "bug"),
    );
    commitAll(newer, "newer done");
    yield* fileSystem.utimes(path.join(older, ".zban", "app-aaaaaa.md"), 2_000_000, 2_000_000);
    yield* fileSystem.utimes(
      path.join(newer, ".zban", "archive", "app-aaaaaa.md"),
      1_000_000,
      1_000_000,
    );
    const links = new Map<string, ReadonlyArray<TestLink>>([
      [
        "app-aaaaaa",
        [
          { worktreePath: newer, run: "active", model: "claude-opus-5-6" },
          { worktreePath: older, run: "active", model: "gpt-6.3-astra" },
        ],
      ],
    ]);
    const tracker = yield* makeTestTracker(repo, links);
    yield* assertCurrentCopy(tracker, repo, {
      key: "app-aaaaaa",
      title: "Newer done",
      state: "closed",
      search: "Newer",
      assignees: ["Claude Opus 5.6", "GPT-6.3-Astra"],
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
