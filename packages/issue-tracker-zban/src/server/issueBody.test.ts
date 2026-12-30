import { expect, it } from "@effect/vitest";

import {
  collectIssueRelations,
  formatIssueBody,
  referencedIssueKeys,
  type IssueRelations,
  type LinkedIssueMeta,
} from "./issueBody.ts";

const emptyRelations: IssueRelations = {
  parent: null,
  children: [],
  blockedBy: [],
  blocks: [],
  related: [],
  discoveredFrom: null,
  discovered: [],
};

const linkedIssue = (
  id: string,
  title: string,
  status: LinkedIssueMeta["status"],
  state: LinkedIssueMeta["state"],
  checklist: LinkedIssueMeta["checklist"] = { checked: 0, total: 0 },
): LinkedIssueMeta => ({ id, title, status, state, checklist });

// @mara verifies REQ-ZBAN-ISSUES
it("returns the body unchanged without tasks or links", () => {
  const body = "Plain body.\n\nWith trailing space   ";
  const output = formatIssueBody({
    scope: "/tmp/project",
    issue: { body, type: "task", checklist: { checked: 0, total: 0 } },
    relations: emptyRelations,
    linked: new Map(),
  });

  expect(output).toBe(body);
});

// @mara verifies REQ-ZBAN-ISSUES
it("appends task progress for plural and singular task counts", () => {
  const plural = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "Plural body\n", type: "task", checklist: { checked: 3, total: 5 } },
    relations: emptyRelations,
    linked: new Map(),
  });
  expect(plural).toBe("Plural body\n\n---\n\n**Tasks:** 3 of 5 tasks");

  const singular = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "Singular body", type: "task", checklist: { checked: 1, total: 1 } },
    relations: emptyRelations,
    linked: new Map(),
  });
  expect(singular).toBe("Singular body\n\n---\n\n**Tasks:** 1 of 1 task");
});

// @mara verifies REQ-ZBAN-ISSUES
it("omits the separator when the body is empty", () => {
  const output = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "", type: "task", checklist: { checked: 0, total: 0 } },
    relations: { ...emptyRelations, parent: "app-dddddd" },
    linked: new Map([
      ["app-dddddd", linkedIssue("app-dddddd", "Parent issue", "in-progress", "open")],
    ]),
  });

  expect(output).toBe(
    [
      "## Links",
      "",
      "**Parent**",
      "- [`app-dddddd`](zban:///tmp/project/app-dddddd) Parent issue (`in-progress`)",
    ].join("\n"),
  );
  expect(output.startsWith("---")).toBe(false);
});

// @mara verifies REQ-ZBAN-ISSUES
it("shows epic child progress with encoded links and child task counts", () => {
  const output = formatIssueBody({
    scope: "/tmp/my project",
    issue: { body: "Epic body", type: "epic", checklist: { checked: 0, total: 0 } },
    relations: {
      ...emptyRelations,
      children: ["app-bbbbbb", "app-cccccc"],
    },
    linked: new Map([
      [
        "app-bbbbbb",
        linkedIssue("app-bbbbbb", "Closed child", "done", "closed", { checked: 2, total: 3 }),
      ],
      ["app-cccccc", linkedIssue("app-cccccc", "Open child", "in-progress", "open")],
    ]),
  });

  expect(output).toBe(
    [
      "Epic body",
      "",
      "---",
      "",
      "## Links",
      "",
      "**Children** (1 of 2 closed)",
      "- [`app-bbbbbb`](zban:///tmp/my%20project/app-bbbbbb) Closed child (`done`, 2 of 3 tasks)",
      "- [`app-cccccc`](zban:///tmp/my%20project/app-cccccc) Open child (`in-progress`)",
    ].join("\n"),
  );
});

// @mara verifies REQ-ZBAN-ISSUES
it("collects own links from current and reverse links from reverseSource, deduplicated", () => {
  const relations = collectIssueRelations(
    {
      parent: "parent-issue",
      blocked_by: ["block-a", "BLOCK-A", "block-b"],
      related: ["rel-first", "REL-FIRST", "shared"],
      discovered_from: "origin-issue",
    },
    {
      children: ["child-a", "Child-A", "child-b"],
      blocks: ["blocked-a", "BLOCKED-A"],
      related_from: ["SHARED", "Rel-First", "reverse-only", "REVERSE-ONLY"],
      discovered: ["Found-A", "found-a", "found-b"],
    },
  );

  expect(relations).toEqual({
    parent: "parent-issue",
    children: ["child-a", "child-b"],
    blockedBy: ["block-a", "block-b"],
    blocks: ["blocked-a"],
    related: ["rel-first", "shared", "reverse-only"],
    discoveredFrom: "origin-issue",
    discovered: ["Found-A", "found-b"],
  });
  expect(referencedIssueKeys(relations)).toEqual([
    "child-a",
    "child-b",
    "parent-issue",
    "block-a",
    "block-b",
    "blocked-a",
    "rel-first",
    "shared",
    "reverse-only",
    "origin-issue",
    "found-a",
    "found-b",
  ]);
});

// @mara verifies REQ-ZBAN-ISSUES
it("renders every relation direction in order and merges related reverse links", () => {
  const relations = collectIssueRelations(
    {
      parent: "app-dddddd",
      blocked_by: ["app-eeeeee"],
      related: ["app-gggggg"],
      discovered_from: "app-hhhhhh",
    },
    {
      children: ["app-cccccc"],
      blocks: ["app-ffffff"],
      related_from: ["APP-GGGGGG", "app-jjjjjj"],
      discovered: ["app-kkkkkk"],
    },
  );

  const output = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "Body", type: "epic", checklist: { checked: 0, total: 0 } },
    relations,
    linked: new Map([
      [
        "app-cccccc",
        linkedIssue("app-cccccc", "Child", "in-progress", "open", { checked: 1, total: 2 }),
      ],
      ["app-dddddd", linkedIssue("app-dddddd", "Parent", "todo", "open", { checked: 2, total: 4 })],
      ["app-eeeeee", linkedIssue("app-eeeeee", "Blocker", "done", "closed")],
      ["app-ffffff", linkedIssue("app-ffffff", "Blocked", "in-progress", "open")],
      ["app-gggggg", linkedIssue("app-gggggg", "Related one", "todo", "open")],
      ["app-jjjjjj", linkedIssue("app-jjjjjj", "Related two", "draft", "open")],
      ["app-hhhhhh", linkedIssue("app-hhhhhh", "Origin", "done", "closed")],
      ["app-kkkkkk", linkedIssue("app-kkkkkk", "Discovery", "todo", "open")],
    ]),
  });

  expect(output).toBe(
    [
      "Body",
      "",
      "---",
      "",
      "## Links",
      "",
      "**Children** (0 of 1 closed)",
      "- [`app-cccccc`](zban:///tmp/project/app-cccccc) Child (`in-progress`, 1 of 2 tasks)",
      "",
      "**Parent**",
      "- [`app-dddddd`](zban:///tmp/project/app-dddddd) Parent (`todo`)",
      "",
      "**Blocked by**",
      "- [`app-eeeeee`](zban:///tmp/project/app-eeeeee) Blocker (`done`)",
      "",
      "**Blocks**",
      "- [`app-ffffff`](zban:///tmp/project/app-ffffff) Blocked (`in-progress`)",
      "",
      "**Related**",
      "- [`app-gggggg`](zban:///tmp/project/app-gggggg) Related one (`todo`)",
      "- [`app-jjjjjj`](zban:///tmp/project/app-jjjjjj) Related two (`draft`)",
      "",
      "**Discovered from**",
      "- [`app-hhhhhh`](zban:///tmp/project/app-hhhhhh) Origin (`done`)",
      "",
      "**Discovered**",
      "- [`app-kkkkkk`](zban:///tmp/project/app-kkkkkk) Discovery (`todo`)",
    ].join("\n"),
  );
});

// @mara verifies REQ-ZBAN-ISSUES
it("renders unresolved keys as plain code without a zban link", () => {
  const output = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "Missing blocker", type: "task", checklist: { checked: 0, total: 0 } },
    relations: { ...emptyRelations, blockedBy: ["app-missing"] },
    linked: new Map(),
  });

  expect(output).toBe(
    ["Missing blocker", "", "---", "", "## Links", "", "**Blocked by**", "- `app-missing`"].join(
      "\n",
    ),
  );
  expect(output).not.toContain("zban://");
});

// @mara verifies REQ-ZBAN-ISSUES
it("collapses a multiline linked title to one line", () => {
  const output = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "Title check", type: "task", checklist: { checked: 0, total: 0 } },
    relations: { ...emptyRelations, parent: "app-mmmmmm" },
    linked: new Map([
      [
        "app-mmmmmm",
        linkedIssue("app-mmmmmm", "First line\n\nSecond   line\tthird ", "todo", "open"),
      ],
    ]),
  });

  expect(output).toBe(
    [
      "Title check",
      "",
      "---",
      "",
      "## Links",
      "",
      "**Parent**",
      "- [`app-mmmmmm`](zban:///tmp/project/app-mmmmmm) First line Second line third (`todo`)",
    ].join("\n"),
  );
});
