import { describe, expect, it } from "vite-plus/test";

import {
  FOOTER_RULE,
  formatChildrenHeading,
  formatTaskLine,
  readFooterProgress,
} from "./generatedFooter.ts";

const childRows = [
  "- [`app-bbbbbb`](<zban:///projects/app/app-bbbbbb>) Closed child (Done)",
  "- [`app-cccccc`](<zban:///projects/app/app-cccccc>) Open child (In progress)",
].join("\n");

// @mara verifies REQ-ZBAN-ISSUES
describe("generatedFooter", () => {
  it.each([
    {
      name: "round trips a generated footer with tasks and children",
      body: `Issue body${FOOTER_RULE}${formatTaskLine({
        checked: 3,
        total: 5,
      })}\n\n## Links\n\n${formatChildrenHeading(1, 2)}\n${childRows}`,
      expected: {
        tasks: { done: 3, total: 5 },
        children: { closed: 1, total: 2 },
      },
    },
    {
      name: "parses the singular task line",
      body: `Issue body${FOOTER_RULE}**Tasks:** 1 of 1 task`,
      expected: {
        tasks: { done: 1, total: 1 },
        children: null,
      },
    },
    {
      name: "parses a footer-only body with no separator",
      body: `${formatTaskLine({
        checked: 2,
        total: 4,
      })}\n\n## Links\n\n${formatChildrenHeading(1, 2)}\n${childRows}`,
      expected: {
        tasks: { done: 2, total: 4 },
        children: { closed: 1, total: 2 },
      },
    },
    {
      name: "parses a children-only footer-only body with no separator",
      body: `## Links\n\n${formatChildrenHeading(2, 3)}\n${childRows}`,
      expected: {
        tasks: null,
        children: { closed: 2, total: 3 },
      },
    },
    {
      name: "ignores fenced examples in an ordinary body",
      body: [
        "Example:",
        "```md",
        "**Children** (1 of 2 closed)",
        "**Tasks:** 3 of 5 tasks",
        "```",
      ].join("\n"),
      expected: { tasks: null, children: null },
    },
    {
      name: "reads the real footer after a fake task line in the body",
      body: `${formatTaskLine({
        checked: 9,
        total: 9,
      })}\n\nUser body${FOOTER_RULE}${formatTaskLine({ checked: 2, total: 4 })}`,
      expected: {
        tasks: { done: 2, total: 4 },
        children: null,
      },
    },
    {
      name: "returns children null when Links starts with another group",
      body: `Issue body${FOOTER_RULE}${formatTaskLine({
        checked: 1,
        total: 2,
      })}\n\n## Links\n\n**Parent**\n- row`,
      expected: {
        tasks: { done: 1, total: 2 },
        children: null,
      },
    },
    {
      name: "ignores a children heading without Links",
      body: formatChildrenHeading(1, 2),
      expected: { tasks: null, children: null },
    },
  ])("$name", ({ body, expected }) => {
    expect(readFooterProgress(body)).toEqual(expected);
  });
});
