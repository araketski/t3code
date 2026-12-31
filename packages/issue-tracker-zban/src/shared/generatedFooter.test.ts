import { describe, expect, it } from "vite-plus/test";

import { formatIssueBody, type IssueRelations, type LinkedIssueMeta } from "../server/issueBody.ts";
import { formatChildrenHeading, readFooterProgress } from "./generatedFooter.ts";

const scope = "/projects/app";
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
  state: LinkedIssueMeta["state"],
): LinkedIssueMeta => ({
  id,
  title,
  state,
  status: state === "closed" ? "done" : "in-progress",
  checklist: { checked: 0, total: 0 },
});

function formatBody(
  body: string,
  options: {
    readonly checklist?: { readonly checked: number; readonly total: number };
    readonly relations?: Partial<IssueRelations>;
    readonly linked?: ReadonlyArray<LinkedIssueMeta>;
  } = {},
): string {
  return formatIssueBody({
    scope,
    issue: {
      body,
      type: "epic",
      checklist: options.checklist ?? { checked: 0, total: 0 },
    },
    relations: { ...emptyRelations, ...options.relations },
    linked: new Map((options.linked ?? []).map((meta) => [meta.id, meta])),
  });
}

// @mara verifies REQ-ZBAN-ISSUES
describe("generatedFooter", () => {
  it.each([
    {
      name: "round trips a generated footer with tasks and children",
      body: formatBody("Issue body", {
        checklist: { checked: 3, total: 5 },
        relations: { children: ["app-bbbbbb", "app-cccccc"] },
        linked: [
          linkedIssue("app-bbbbbb", "Closed child", "closed"),
          linkedIssue("app-cccccc", "Open child", "open"),
        ],
      }),
      expected: {
        tasks: { done: 3, total: 5 },
        children: { closed: 1, total: 2 },
      },
    },
    {
      name: "parses the singular task line",
      body: formatBody("Issue body", { checklist: { checked: 1, total: 1 } }),
      expected: {
        tasks: { done: 1, total: 1 },
        children: null,
      },
    },
    {
      name: "parses a footer-only body with no separator",
      body: formatBody("", {
        checklist: { checked: 2, total: 4 },
        relations: { children: ["app-bbbbbb", "app-cccccc"] },
        linked: [
          linkedIssue("app-bbbbbb", "Closed child", "closed"),
          linkedIssue("app-cccccc", "Open child", "open"),
        ],
      }),
      expected: {
        tasks: { done: 2, total: 4 },
        children: { closed: 1, total: 2 },
      },
    },
    {
      name: "parses a children-only footer-only body with no separator",
      body: formatBody("", {
        relations: { children: ["app-bbbbbb", "app-cccccc", "app-dddddd"] },
        linked: [
          linkedIssue("app-bbbbbb", "Closed child", "closed"),
          linkedIssue("app-cccccc", "Closed child", "closed"),
          linkedIssue("app-dddddd", "Open child", "open"),
        ],
      }),
      expected: {
        tasks: null,
        children: { closed: 2, total: 3 },
      },
    },
    {
      name: "ignores fenced examples in an ordinary body",
      body: formatBody(
        [
          "Example:",
          "```md",
          "**Children** (1 of 2 closed)",
          "**Tasks:** 3 of 5 tasks",
          "```",
        ].join("\n"),
      ),
      expected: { tasks: null, children: null },
    },
    {
      name: "ignores a task line written by the author when there are no tasks or links",
      body: formatBody("**Tasks:** 3 of 5 tasks"),
      expected: { tasks: null, children: null },
    },
    {
      name: "reads the real footer after a fake task line in the body",
      body: formatBody("**Tasks:** 9 of 9 tasks\n\nUser body", {
        checklist: { checked: 2, total: 4 },
      }),
      expected: {
        tasks: { done: 2, total: 4 },
        children: null,
      },
    },
    {
      name: "reads the server's real empty marker after a copied footer with its marker",
      body: formatBody(formatBody("Copied body", { checklist: { checked: 2, total: 3 } })),
      expected: { tasks: null, children: null },
    },
    {
      name: "reads the real footer after a copied footer with its marker",
      body: formatBody(formatBody("Copied body", { checklist: { checked: 2, total: 3 } }), {
        checklist: { checked: 4, total: 5 },
      }),
      expected: {
        tasks: { done: 4, total: 5 },
        children: null,
      },
    },
    {
      name: "ignores a body without a marker",
      body: "Issue body\n\n---\n\n**Tasks:** 3 of 5 tasks",
      expected: { tasks: null, children: null },
    },
    {
      name: "returns children null when Links starts with another group",
      body: formatBody("Issue body", {
        checklist: { checked: 1, total: 2 },
        relations: { parent: ["app-eeeeee"] },
      }),
      expected: {
        tasks: { done: 1, total: 2 },
        children: null,
      },
    },
    {
      name: "ignores a children heading without Links",
      body: formatBody(formatChildrenHeading(1, 2)),
      expected: { tasks: null, children: null },
    },
  ])("$name", ({ body, expected }) => {
    expect(readFooterProgress(body)).toEqual(expected);
  });
});
