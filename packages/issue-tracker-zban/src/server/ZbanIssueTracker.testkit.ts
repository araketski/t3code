// oxlint-disable-next-line effecttsgo/node-builtin-import -- Drives real git repositories in the integration tests.
import * as NodeChildProcess from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Reads issue file mtimes in the integration tests.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Resolves repo-relative issue paths in the integration tests.
import * as NodePath from "node:path";
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { StandaloneIssueTrackerApi } from "@t3tools/source-control-core/server/IssueTracker";

import {
  dirtyIssuePathsStatusArgs,
  issueHistoryLogArgs,
  issueUpdateTimesLogArgs,
  mergeIssueUpdateTimes,
  parseDirtyIssuePaths,
  parseIssueHistoryBlobs,
  parseIssueUpdateTimes,
} from "./copyChoice.ts";
import * as ZbanIssueTracker from "./ZbanIssueTracker.ts";
import * as ZbanProjects from "./ZbanProjects.ts";
import * as ZbanThreads from "./ZbanThreads.ts";

export const issue = (title: string, status: string, tags: string) => `---
title: ${title}
status: ${status}
type: bug
tags: [${tags}]
created_at: 2026-12-01T10:00:00Z
${status === "done" ? "closed_at: 2026-12-02T10:00:00Z\n" : ""}---

Body of ${title}.
`;

export interface IssueFileSpec {
  readonly title: string;
  readonly status?: string;
  readonly type?: string;
  readonly priority?: string;
  readonly tags?: ReadonlyArray<string>;
  readonly parent?: string;
  readonly blockedBy?: ReadonlyArray<string>;
  readonly related?: ReadonlyArray<string>;
  readonly discoveredFrom?: string;
  readonly body?: string;
}

export const issueFile = ({
  title,
  status = "todo",
  type = "bug",
  priority,
  tags = [],
  parent,
  blockedBy = [],
  related = [],
  discoveredFrom,
  body = `Body of ${title}.`,
}: IssueFileSpec): string =>
  [
    "---",
    `title: ${title}`,
    `status: ${status}`,
    `type: ${type}`,
    ...(priority === undefined ? [] : [`priority: ${priority}`]),
    `tags: [${tags.join(", ")}]`,
    ...(parent === undefined ? [] : [`parent: ${parent}`]),
    ...(blockedBy.length === 0 ? [] : [`blocked_by: [${blockedBy.join(", ")}]`]),
    ...(related.length === 0 ? [] : [`related: [${related.join(", ")}]`]),
    ...(discoveredFrom === undefined ? [] : [`discovered_from: ${discoveredFrom}`]),
    "created_at: 2026-12-01T10:00:00Z",
    ...(status === "done" || status === "cancelled" ? ["closed_at: 2026-12-02T10:00:00Z"] : []),
    "---",
    "",
    body,
    "",
  ].join("\n");

export interface TestLink {
  readonly worktreePath: string | null;
  readonly run?: "active" | "completed";
  readonly role?: string | null;
  readonly model?: string;
  readonly issueCount?: number;
  readonly pullRequests?: ReadonlyArray<ZbanThreads.LinkedThreadPullRequest>;
}

const TEST_GIT_CONFIG = [
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@example.com",
  "-c",
  "commit.gpgsign=false",
] as const;

export const git = (
  cwd: string,
  args: ReadonlyArray<string>,
  env?: Readonly<Record<string, string>>,
): string =>
  NodeChildProcess.execFileSync("git", [...TEST_GIT_CONFIG, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...(env === undefined ? {} : { env: { ...process.env, ...env } }),
  });

export const writeText = (file: string, contents: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
    yield* fileSystem.writeFileString(file, contents);
  });

export const commitAll = (cwd: string, message: string, env?: Readonly<Record<string, string>>) => {
  git(cwd, ["add", "-A"]);
  git(cwd, ["commit", "--quiet", "-m", message], env);
};

export const initTestRepo = (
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

const testIssueHistoryBlobs = (
  input: {
    readonly root: string;
    readonly requests: ReadonlyArray<{
      readonly folder: string;
      readonly keys: ReadonlyArray<string>;
    }>;
  },
  subpath = "",
): ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>> => {
  const zbanPrefix = subpath === "" ? ".zban/" : `${subpath}/.zban/`;
  const result = new Map<string, ReadonlyMap<string, ReadonlySet<string>>>();
  for (const request of input.requests) {
    const keys = [...new Set(request.keys.map((key) => key.toLowerCase()))];
    const worktreeRoot =
      subpath === ""
        ? request.folder
        : request.folder.slice(0, request.folder.length - subpath.length - 1);
    let output: string;
    try {
      output = git(worktreeRoot, issueHistoryLogArgs("HEAD", zbanPrefix, keys));
    } catch {
      continue;
    }
    const blobs = parseIssueHistoryBlobs(output, zbanPrefix);
    const requested = new Map<string, ReadonlySet<string>>();
    for (const key of keys) {
      const set = blobs.get(key);
      if (set !== undefined && set.size > 0) requested.set(key, set);
    }
    result.set(request.folder, requested);
  }
  return result;
};

const runTestGit = (cwd: string, args: ReadonlyArray<string>): string | null => {
  try {
    return git(cwd, args);
  } catch {
    return null;
  }
};

const testIssueUpdateTimes = (
  input: {
    readonly root: string;
    readonly folders: ReadonlyArray<string>;
  },
  subpath = "",
): ReadonlyMap<string, ReadonlyMap<string, string>> => {
  const zbanPrefix = subpath === "" ? ".zban/" : `${subpath}/.zban/`;
  const result = new Map<string, ReadonlyMap<string, string>>();
  for (const folder of new Set(input.folders)) {
    const worktreeRoot =
      subpath === "" ? folder : folder.slice(0, folder.length - subpath.length - 1);
    const logOutput = runTestGit(worktreeRoot, issueUpdateTimesLogArgs("HEAD", zbanPrefix));
    const statusOutput = runTestGit(worktreeRoot, dirtyIssuePathsStatusArgs(zbanPrefix));
    if (logOutput === null && statusOutput === null) continue;
    const committed: ReadonlyMap<string, string> =
      logOutput === null ? new Map() : parseIssueUpdateTimes(logOutput, zbanPrefix);
    const dirty: Array<{ readonly key: string; readonly mtimeMs: number }> = [];
    if (statusOutput !== null) {
      for (const { key, relativePath } of parseDirtyIssuePaths(statusOutput, zbanPrefix)) {
        try {
          const file = NodePath.join(worktreeRoot, relativePath);
          dirty.push({ key, mtimeMs: NodeFS.statSync(file).mtimeMs });
        } catch {
          // The file vanished after status; keep its commit time.
        }
      }
    }
    result.set(folder, mergeIssueUpdateTimes(committed, dirty));
  }
  return result;
};

const makeTestProjects = (repoRoot: string, subpath = "") => {
  const scope = subpath === "" ? repoRoot : `${repoRoot}/${subpath}`;
  return {
    list: Effect.succeed([{ title: "Project", root: scope }]),
    worktrees: (
      root: string,
      holds: (folder: string, worktreeRoot: string) => Effect.Effect<boolean>,
    ): Effect.Effect<ReadonlyArray<string>> =>
      root === scope
        ? Effect.filter(
            testWorktreeFolders(repoRoot).filter((wt) => wt !== repoRoot),
            (wt) => holds(subpath === "" ? wt : `${wt}/${subpath}`, wt),
            { concurrency: 16 },
          ).pipe(
            Effect.map((matched) =>
              matched.map((wt) => (subpath === "" ? wt : `${wt}/${subpath}`)),
            ),
          )
        : Effect.succeed([]),
    issueHistoryBlobs: (input: {
      readonly root: string;
      readonly requests: ReadonlyArray<{
        readonly folder: string;
        readonly keys: ReadonlyArray<string>;
      }>;
    }) => Effect.sync(() => testIssueHistoryBlobs(input, subpath)),
    issueUpdateTimes: (input: { readonly root: string; readonly folders: ReadonlyArray<string> }) =>
      Effect.sync(() => testIssueUpdateTimes(input, subpath)),
  };
};

const makeTestThreads = (
  scopeRoot: string,
  links: ReadonlyMap<string, ReadonlyArray<TestLink>>,
  callsByKey: ReadonlyMap<string, ReadonlyArray<ZbanThreads.IssueToolCall>> = new Map(),
) => ({
  linkedTo: ({ scope, key }: { readonly scope: string; readonly key: string }) =>
    Effect.succeed(
      scope === scopeRoot
        ? (links.get(key) ?? []).map((link, index) => ({
            id: ThreadId.make(`${key}-${index}`),
            model: link.model ?? "claude-opus-5-6",
            linkedAt: "2026-12-01T10:00:00.000Z",
            role: link.role === undefined ? "implementation" : link.role,
            run: link.run ?? "active",
            worktreePath: link.worktreePath,
            issueCount: link.issueCount ?? 1,
            pullRequests: link.pullRequests ?? [],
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
    if (scope !== scopeRoot) return Effect.succeed(new Map<string, ReadonlyArray<string>>());
    const wanted = keys === undefined ? undefined : new Set(keys.map((key) => key.toLowerCase()));
    const grouped = new Map<string, Set<string>>();
    for (const [key, linked] of links) {
      const normalized = key.toLowerCase();
      if (wanted !== undefined && !wanted.has(normalized)) continue;
      let paths = grouped.get(normalized);
      if (paths === undefined) {
        paths = new Set();
        grouped.set(normalized, paths);
      }
      for (const link of linked) {
        if (link.worktreePath !== null) paths.add(link.worktreePath);
      }
    }
    return Effect.succeed(new Map([...grouped].map(([key, paths]) => [key, [...paths]])));
  },
  issueCalls: ({
    threadIds,
    key,
  }: {
    readonly threadIds: ReadonlyArray<ThreadId>;
    readonly key: string;
  }) => {
    const allowed = new Set(threadIds);
    return Effect.succeed(
      (callsByKey.get(key.toLowerCase()) ?? []).filter((entry) => allowed.has(entry.threadId)),
    );
  },
});

export const makeTestTracker = (
  repo: string,
  links: ReadonlyMap<string, ReadonlyArray<TestLink>>,
  subpath = "",
  callsByKey: ReadonlyMap<string, ReadonlyArray<ZbanThreads.IssueToolCall>> = new Map(),
) => {
  const scope = subpath === "" ? repo : `${repo}/${subpath}`;
  return ZbanIssueTracker.make.pipe(
    Effect.provideService(ZbanProjects.ZbanProjects, makeTestProjects(repo, subpath)),
    Effect.provideService(ZbanThreads.ZbanThreads, makeTestThreads(scope, links, callsByKey)),
  );
};

export const assertCurrentCopy = (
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
