import { expect, it } from "@effect/vitest";

import { bodyWithoutFooter, FOOTER_MARKER, readFooterLinks } from "../shared/generatedFooter.ts";
import {
  collectIssueRelations,
  formatIssueBody,
  referencedIssueKeys,
  type IssueRelations,
  type LinkedIssueMeta,
} from "./issueBody.ts";
import { statusName } from "./statusName.ts";

const emptyRelations: IssueRelations = {
  children: [],
  parent: [],
  blockedBy: [],
  blocks: [],
  related: [],
  discoveredFrom: [],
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
it("appends the marker without tasks or links", () => {
  const body = "Plain body.\n\nWith trailing space   ";
  const output = formatIssueBody({
    scope: "/tmp/project",
    issue: { body, type: "task", checklist: { checked: 0, total: 0 } },
    relations: emptyRelations,
    linked: new Map(),
  });
  expect(output).toBe(`Plain body.\n\nWith trailing space\n\n${FOOTER_MARKER}`);

  const empty = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: " \n", type: "task", checklist: { checked: 0, total: 0 } },
    relations: emptyRelations,
    linked: new Map(),
  });
  expect(empty).toBe("");
});

// @mara verifies REQ-ZBAN-ISSUES
it("appends task progress for plural and singular task counts", () => {
  const plural = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "Plural body\n", type: "task", checklist: { checked: 3, total: 5 } },
    relations: emptyRelations,
    linked: new Map(),
  });
  expect(plural).toBe(`Plural body\n\n${FOOTER_MARKER}\n\n---\n\n**Tasks:** 3 of 5 tasks`);

  const singular = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "Singular body", type: "task", checklist: { checked: 1, total: 1 } },
    relations: emptyRelations,
    linked: new Map(),
  });
  expect(singular).toBe(`Singular body\n\n${FOOTER_MARKER}\n\n---\n\n**Tasks:** 1 of 1 task`);
});

// @mara verifies REQ-ZBAN-ISSUES
it("omits the separator when the body is empty", () => {
  const output = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "", type: "task", checklist: { checked: 0, total: 0 } },
    relations: { ...emptyRelations, parent: ["app-dddddd"] },
    linked: new Map([
      ["app-dddddd", linkedIssue("app-dddddd", "Parent issue", "in-progress", "open")],
    ]),
  });

  expect(output).toBe(
    [
      FOOTER_MARKER,
      "",
      "## Links",
      "",
      "**Parent**",
      "- [`app-dddddd`](<zban:///tmp/project/app-dddddd>) Parent issue (In progress)",
    ].join("\n"),
  );
  expect(output.startsWith("---")).toBe(false);
});

// @mara verifies REQ-ZBAN-ISSUES
it("shows epic child progress with angle-bracket encoded links and child task counts", () => {
  const output = formatIssueBody({
    scope: "/tmp/my (project)",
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
      FOOTER_MARKER,
      "",
      "---",
      "",
      "## Links",
      "",
      "**Children** (1 of 2 closed)",
      "- [`app-bbbbbb`](<zban:///tmp/my%20(project)/app-bbbbbb>) Closed child (Done, 2 of 3 tasks)",
      "- [`app-cccccc`](<zban:///tmp/my%20(project)/app-cccccc>) Open child (In progress)",
    ].join("\n"),
  );
});

// @mara verifies REQ-ZBAN-ISSUES
it("omits child closed progress when any child could not be resolved", () => {
  const output = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "Epic body", type: "epic", checklist: { checked: 0, total: 0 } },
    relations: { ...emptyRelations, children: ["app-bbbbbb", "app-missing"] },
    linked: new Map([
      ["app-bbbbbb", linkedIssue("app-bbbbbb", "Resolved child", "done", "closed")],
    ]),
  });

  expect(output).toContain("**Children**\n- [`app-bbbbbb`]");
  expect(output).not.toContain("closed)");
  expect(output).toContain("- `app-missing`");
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
    children: ["child-a", "child-b"],
    parent: ["parent-issue"],
    blockedBy: ["block-a", "block-b"],
    blocks: ["blocked-a"],
    related: ["rel-first", "shared", "reverse-only"],
    discoveredFrom: ["origin-issue"],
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
it("renders all seven relation groups in fixed order", () => {
  const output = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "Body", type: "task", checklist: { checked: 0, total: 0 } },
    relations: {
      children: ["app-aaaaaa"],
      parent: ["app-bbbbbb"],
      blockedBy: ["app-cccccc"],
      blocks: ["app-dddddd"],
      related: ["app-eeeeee"],
      discoveredFrom: ["app-ffffff"],
      discovered: ["app-gggggg"],
    },
    linked: new Map([
      ["app-aaaaaa", linkedIssue("app-aaaaaa", "Child", "todo", "open")],
      ["app-bbbbbb", linkedIssue("app-bbbbbb", "Parent", "todo", "open")],
      ["app-cccccc", linkedIssue("app-cccccc", "Blocked by", "todo", "open")],
      ["app-dddddd", linkedIssue("app-dddddd", "Blocks", "todo", "open")],
      ["app-eeeeee", linkedIssue("app-eeeeee", "Related", "todo", "open")],
      ["app-ffffff", linkedIssue("app-ffffff", "Discovered from", "todo", "open")],
      ["app-gggggg", linkedIssue("app-gggggg", "Discovered", "todo", "open")],
    ]),
  });

  const positions = [
    "**Children** (0 of 1 closed)",
    "**Parent**",
    "**Blocked by**",
    "**Blocks**",
    "**Related**",
    "**Discovered from**",
    "**Discovered**",
  ].map((heading) => output.indexOf(heading));
  expect(positions.every((pos) => pos > 0)).toBe(true);
  expect(positions).toEqual([...positions].toSorted((a, b) => a - b));
});

// @mara verifies REQ-ZBAN-ISSUES
it("escapes Markdown, HTML entities, and math delimiters in linked titles", () => {
  const output = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: "Body", type: "task", checklist: { checked: 0, total: 0 } },
    relations: { ...emptyRelations, related: ["app-aaaaaa"] },
    linked: new Map([
      [
        "app-aaaaaa",
        linkedIssue(
          "app-aaaaaa",
          "Fix [web] <Dialog>\n&amp; **bold** _a_ ~s~ `code` $x$ \\(y\\)",
          "todo",
          "open",
        ),
      ],
    ]),
  });

  expect(output).toContain(
    "- [`app-aaaaaa`](<zban:///tmp/project/app-aaaaaa>) Fix &#91;web&#93; &#60;Dialog&#62; &#38;amp; &#42;&#42;bold&#42;&#42; &#95;a&#95; &#126;s&#126; &#96;code&#96; &#36;x&#36; &#92;(y&#92;) (To do)",
  );
  expect(output).not.toContain("\\[");
});

// @mara verifies REQ-ZBAN-ISSUES
it("names every zban status and keeps unknown status text", () => {
  const names = Object.fromEntries(
    ["draft", "todo", "in-progress", "done", "cancelled", "custom", "toString"].map((status) => [
      status,
      statusName(status),
    ]),
  );
  expect(names).toEqual({
    draft: "Draft",
    todo: "To do",
    "in-progress": "In progress",
    done: "Done",
    cancelled: "Cancelled",
    custom: "custom",
    toString: "toString",
  });
});

// @mara verifies REQ-ZBAN-ISSUES
it("reads back every linked issue that the footer writes, and nothing the author wrote", () => {
  const authored = [
    "Body with its own list:",
    "",
    "## Links",
    "",
    "**Parent**",
    "- [`app-zzzzzz`](<zban:///tmp/project/app-zzzzzz>) Decoy (Done)",
  ].join("\n");
  const output = formatIssueBody({
    scope: "/tmp/project",
    issue: { body: authored, type: "epic", checklist: { checked: 1, total: 2 } },
    relations: {
      ...emptyRelations,
      children: ["app-aaaaaa", "app-bbbbbb"],
      blockedBy: ["app-cccccc", "app-missing"],
      related: ["app-dddddd"],
    },
    linked: new Map([
      [
        "app-aaaaaa",
        linkedIssue("app-aaaaaa", "Child (one)", "done", "closed", { checked: 3, total: 3 }),
      ],
      ["app-bbbbbb", linkedIssue("app-bbbbbb", "Child two", "in-progress", "open")],
      ["app-cccccc", linkedIssue("app-cccccc", "Blocker", "cancelled", "closed")],
      ["app-dddddd", linkedIssue("app-dddddd", "Fix [web] <Dialog> & `code`", "draft", "open")],
    ]),
  });

  expect(readFooterLinks(output)).toEqual([
    {
      label: "Children",
      links: [
        {
          key: "app-aaaaaa",
          url: "zban:///tmp/project/app-aaaaaa",
          title: "Child (one)",
          state: { category: "closed", name: "Done", closeReason: "completed" },
          tasks: { done: 3, total: 3 },
        },
        {
          key: "app-bbbbbb",
          url: "zban:///tmp/project/app-bbbbbb",
          title: "Child two",
          state: { category: "open", name: "In progress" },
          tasks: null,
        },
      ],
    },
    {
      label: "Blocked by",
      links: [
        {
          key: "app-cccccc",
          url: "zban:///tmp/project/app-cccccc",
          title: "Blocker",
          state: { category: "closed", name: "Cancelled", closeReason: "cancelled" },
          tasks: null,
        },
        { key: "app-missing", url: null, title: null, state: null, tasks: null },
      ],
    },
    {
      label: "Related",
      links: [
        {
          key: "app-dddddd",
          url: "zban:///tmp/project/app-dddddd",
          title: "Fix [web] <Dialog> & `code`",
          state: { category: "open", name: "Draft" },
          tasks: null,
        },
      ],
    },
  ]);
  expect(bodyWithoutFooter(output)).toBe(authored);
  // The author's own list is not a footer, so it yields no links.
  expect(readFooterLinks(authored)).toEqual([]);
  expect(readFooterLinks(`${authored}\n\n${FOOTER_MARKER}`)).toEqual([]);
});
