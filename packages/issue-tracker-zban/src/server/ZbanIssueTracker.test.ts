import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ThreadId } from "@t3tools/contracts/baseSchemas";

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
                  },
                ]
              : [],
          ),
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
