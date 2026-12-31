import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";

import {
  extractChecklistDiff,
  isClosingStatus,
  parseIssueToolCall,
  summarizeIssueCall,
  zbanToolAction,
  type RawIssueToolRow,
} from "./issueChanges.ts";

// @mara verifies REQ-ZBAN-ACTIVITY
it("treats newly added unchecked tasks as description edits rather than unticked tasks", () => {
  const diff = extractChecklistDiff(
    ["- [ ] Existing task"],
    ["- [ ] Existing task\n- [ ] Brand new task"],
  );
  expect(diff.ticked).toEqual([]);
  expect(diff.unticked).toEqual([]);
  expect(diff.descriptionEdits).toHaveLength(1);
});
import type { IssueToolCall, IssueToolChanges } from "./ZbanThreads.ts";

const threadId = ThreadId.make("thread-a");
const threadLink = "<t3-thread://v1/thread-a>";
const options = { scope: "/tmp/project", omitClosingStatus: false };

const row = (overrides: Partial<RawIssueToolRow> = {}): RawIssueToolRow => ({
  id: "call-1",
  threadId,
  status: "completed",
  updatedAt: "2026-12-01T10:00:00.000Z",
  completedAt: "2026-12-01T10:05:00.000Z",
  runModel: "claude-opus-5-6",
  toolName: "mcp__zban__update_issue",
  toolSourceKey: "mcp:zban",
  inputJson: JSON.stringify({ id: "app-target" }),
  outputJson: null,
  ...overrides,
});

const noChanges: IssueToolChanges = {
  title: null,
  status: null,
  type: null,
  priority: null,
  parent: null,
  noParent: false,
  discoveredFrom: null,
  noDiscoveredFrom: false,
  addBlockedBy: [],
  removeBlockedBy: [],
  addRelated: [],
  removeRelated: [],
  addTag: [],
  removeTag: [],
  append: null,
  body: null,
  replaceOld: [],
  replaceNew: [],
  handoff: null,
  noHandoff: false,
};

const call = (
  overrides: Omit<Partial<IssueToolCall>, "changes"> & {
    readonly changes?: Partial<IssueToolChanges>;
  } = {},
): IssueToolCall => {
  const { changes, ...rest } = overrides;
  return {
    id: "call-1",
    threadId,
    model: "claude-opus-5-6",
    at: "2026-12-01T10:05:00.000Z",
    action: "update",
    outputClosedAt: null,
    ...rest,
    changes: { ...noChanges, ...changes },
  };
};

// @mara verifies REQ-ZBAN-ACTIVITY
it("detects zban create and update tool names across providers", () => {
  expect(isClosingStatus("done")).toBe(true);
  expect(isClosingStatus("cancelled")).toBe(true);
  expect(isClosingStatus("in-progress")).toBe(false);
  expect(isClosingStatus(null)).toBe(false);

  expect(zbanToolAction("zban.update_issue", null)).toBe("update");
  expect(zbanToolAction("zban.create_issue", null)).toBe("create");
  expect(zbanToolAction("mcp__zban__update_issue", null)).toBe("update");
  expect(zbanToolAction("mcp__zban__create_issue", null)).toBe("create");
  expect(zbanToolAction("zban_update_issue", null)).toBe("update");
  expect(zbanToolAction("update_issue", "mcp:zban")).toBe("update");
  expect(zbanToolAction("mcp__zban__update_issue", "mcp:zban")).toBe("update");
  expect(zbanToolAction("zban.list_issues", null)).toBeNull();
  expect(zbanToolAction("zban.show_issues", null)).toBeNull();
  expect(zbanToolAction("linear.update_issue", null)).toBeNull();
  expect(zbanToolAction("github.create_issue", null)).toBeNull();
  expect(zbanToolAction("mcp__linear__update_issue", null)).toBeNull();
  expect(zbanToolAction(null, "mcp:zban")).toBeNull();
  expect(zbanToolAction("anything", "mcp:zban")).toBeNull();
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("parses Codex, Claude, and Antigravity output shapes", () => {
  const codex = parseIssueToolCall(
    row({
      id: "call-create",
      toolName: "zban.create_issue",
      toolSourceKey: null,
      inputJson: JSON.stringify({ title: "New issue" }),
      outputJson: JSON.stringify({ id: "APP-TARGET", closed_at: null }),
    }),
    "app-target",
  );
  expect(codex).toMatchObject({
    id: "call-create",
    action: "create",
    model: "claude-opus-5-6",
    at: "2026-12-01T10:05:00.000Z",
    outputClosedAt: null,
  });

  const claude = parseIssueToolCall(
    row({
      outputJson: JSON.stringify({
        content: [{ type: "text", text: "ok" }],
        structuredContent: { id: "app-target", closed_at: "2026-12-01T11:00:00Z" },
      }),
    }),
    "app-target",
  );
  expect(claude).toMatchObject({
    action: "update",
    outputClosedAt: "2026-12-01T11:00:00Z",
  });

  const claudeContentJson = parseIssueToolCall(
    row({
      outputJson: JSON.stringify({
        content: JSON.stringify({ id: "app-target", closed_at: "2026-12-01T12:00:00Z" }),
      }),
    }),
    "app-target",
  );
  expect(claudeContentJson).toMatchObject({
    action: "update",
    outputClosedAt: "2026-12-01T12:00:00Z",
  });

  const antigravity = parseIssueToolCall(
    row({
      toolName: "mcp__zban__create_issue",
      inputJson: JSON.stringify({ title: "New issue" }),
      outputJson: JSON.stringify(JSON.stringify({ id: "app-target", closed_at: null })),
    }),
    "app-target",
  );
  expect(antigravity).toMatchObject({ action: "create", outputClosedAt: null });

  const omittedUpdateOutput = parseIssueToolCall(
    row({
      completedAt: null,
      inputJson: JSON.stringify({ id: "app-target", status: "done" }),
      outputJson: null,
    }),
    "app-target",
  );
  expect(omittedUpdateOutput).toMatchObject({
    action: "update",
    at: "2026-12-01T10:00:00.000Z",
    outputClosedAt: null,
    changes: { status: "done" },
  });

  const omittedCreateOutput = parseIssueToolCall(
    row({
      toolName: "mcp__zban__create_issue",
      inputJson: JSON.stringify({ title: "New issue" }),
      outputJson: null,
    }),
    "app-target",
  );
  expect(omittedCreateOutput).toBeNull();
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("extracts structured changes from input and keeps raw text fields", () => {
  const parsed = parseIssueToolCall(
    row({
      inputJson: JSON.stringify({
        id: " app-TARGET ",
        title: "  New title  ",
        status: " done ",
        type: " bug ",
        priority: " high ",
        parent: " app-parent ",
        no_parent: true,
        discovered_from: " app-disc ",
        no_discovered_from: true,
        add_blocked_by: [" app-block ", "", "  "],
        remove_blocked_by: ["app-unblock"],
        add_related: [" app-rel "],
        remove_related: ["app-unrel"],
        add_tag: [" ui ", ""],
        remove_tag: [" old "],
        append: "\n## Section\n\ntext\n",
        body: "  body  ",
        replace_old: ["  - [ ] old  "],
        replace_new: ["  - [x] new  "],
        handoff: "note\n",
        no_handoff: false,
        ignored: "x",
      }),
    }),
    "app-target",
  );
  expect(parsed?.changes).toEqual({
    title: "New title",
    status: "done",
    type: "bug",
    priority: "high",
    parent: "app-parent",
    noParent: true,
    discoveredFrom: "app-disc",
    noDiscoveredFrom: true,
    addBlockedBy: ["app-block"],
    removeBlockedBy: ["app-unblock"],
    addRelated: ["app-rel"],
    removeRelated: ["app-unrel"],
    addTag: ["ui"],
    removeTag: ["old"],
    append: "\n## Section\n\ntext\n",
    body: "  body  ",
    replaceOld: ["  - [ ] old  "],
    replaceNew: ["  - [x] new  "],
    handoff: "note\n",
    noHandoff: false,
  });

  expect(parseIssueToolCall(row({ inputJson: "[]" }), "app-target")).toBeNull();
  expect(parseIssueToolCall(row({ inputJson: "not json" }), "app-target")).toBeNull();
  expect(parseIssueToolCall(row({ inputJson: null }), "app-target")).toBeNull();
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("rejects failed calls", () => {
  expect(parseIssueToolCall(row({ status: "failed" }), "app-target")).toBeNull();
  expect(
    parseIssueToolCall(row({ outputJson: JSON.stringify({ error: "boom" }) }), "app-target"),
  ).toBeNull();
  expect(
    parseIssueToolCall(row({ outputJson: JSON.stringify({ isError: true }) }), "app-target"),
  ).toBeNull();
  expect(
    parseIssueToolCall(row({ outputJson: "Error: something broke" }), "app-target"),
  ).toBeNull();
  expect(
    parseIssueToolCall(
      row({ outputJson: JSON.stringify(JSON.stringify("Error: inner")) }),
      "app-target",
    ),
  ).toBeNull();
  expect(
    parseIssueToolCall(
      row({ outputJson: JSON.stringify({ content: "Error: content failed" }) }),
      "app-target",
    ),
  ).toBeNull();
  expect(
    parseIssueToolCall(
      row({ outputJson: JSON.stringify({ structuredContent: { error: "nested" } }) }),
      "app-target",
    ),
  ).toBeNull();
  expect(
    parseIssueToolCall(
      row({ outputJson: JSON.stringify({ error: null, id: "app-target" }) }),
      "app-target",
    ),
  ).not.toBeNull();
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("matches only the call's own issue key", () => {
  const mentionsTarget = row({
    toolName: "zban.update_issue",
    inputJson: JSON.stringify({
      id: "app-other",
      body: "Fixes app-target",
      append: "Also app-target",
      add_blocked_by: ["app-target"],
      parent: "app-target",
    }),
    outputJson: JSON.stringify({ id: "app-other" }),
  });
  expect(parseIssueToolCall(mentionsTarget, "app-target")).toBeNull();
  expect(parseIssueToolCall(mentionsTarget, "app-other")).not.toBeNull();

  const createForOther = row({
    toolName: "zban.create_issue",
    inputJson: JSON.stringify({ title: "app-target", body: "mentions app-target" }),
    outputJson: JSON.stringify({ id: "app-other" }),
  });
  expect(parseIssueToolCall(createForOther, "app-target")).toBeNull();
  expect(parseIssueToolCall(createForOther, "app-other")).not.toBeNull();

  const createForTarget = row({
    toolName: "zban.create_issue",
    inputJson: JSON.stringify({ title: "Unrelated", body: "mentions app-other" }),
    outputJson: JSON.stringify({ id: "app-target" }),
  });
  expect(parseIssueToolCall(createForTarget, "app-target")).not.toBeNull();

  const mismatchedOutput = row({
    inputJson: JSON.stringify({ id: "app-target" }),
    outputJson: JSON.stringify({ id: "app-other" }),
  });
  expect(parseIssueToolCall(mismatchedOutput, "app-target")).toBeNull();
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("diffs ticked and unticked tasks apart from description edits", () => {
  expect(extractChecklistDiff(["- [ ] one\n- [x] two"], ["- [x] one\n- [ ] two"])).toEqual({
    ticked: ["one"],
    unticked: ["two"],
    descriptionEdits: [],
  });

  expect(extractChecklistDiff(["Old text"], ["New text"])).toEqual({
    ticked: [],
    unticked: [],
    descriptionEdits: [{ oldText: "Old text", newText: "New text" }],
  });

  expect(extractChecklistDiff(["- [ ] one\nOld prose"], ["- [x] one\nNew prose"])).toEqual({
    ticked: ["one"],
    unticked: [],
    descriptionEdits: [{ oldText: "- [ ] one\nOld prose", newText: "- [x] one\nNew prose" }],
  });

  expect(extractChecklistDiff(["only old"], [])).toEqual({
    ticked: [],
    unticked: [],
    descriptionEdits: [],
  });
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("summarizes a created issue", () => {
  expect(summarizeIssueCall(call({ action: "create" }), options)).toBe(`Created in ${threadLink}`);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("summarizes a combined update in one entry", () => {
  const summary = summarizeIssueCall(
    call({
      changes: {
        replaceOld: ["- [ ] first\n- [ ] second"],
        replaceNew: ["- [x] first\n- [x] second"],
        append: "## Summary of Changes\n\nDone.",
        status: "done",
      },
    }),
    options,
  );
  expect(summary).toContain(
    `Ticked 2 tasks, added Summary of Changes, moved to Done in ${threadLink}`,
  );
  expect(summary).toContain("- first\n- second");
  expect(summary).toContain("<details><summary>Summary of Changes</summary>");
  expect(summary).toContain("```markdown\n## Summary of Changes\n\nDone.\n```");
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("omits the closing status when asked and drops closing-only calls", () => {
  const closingOnly = call({ changes: { status: "done" } });
  expect(summarizeIssueCall(closingOnly, options)).toBe(`Moved to Done in ${threadLink}`);
  expect(summarizeIssueCall(closingOnly, { ...options, omitClosingStatus: true })).toBeNull();
  expect(
    summarizeIssueCall(call({ changes: { status: "cancelled" } }), {
      ...options,
      omitClosingStatus: true,
    }),
  ).toBeNull();
  expect(
    summarizeIssueCall(call({ changes: { status: "in-progress" } }), {
      ...options,
      omitClosingStatus: true,
    }),
  ).toBe(`Moved to In progress in ${threadLink}`);

  const renamedAndClosed = call({ changes: { title: "Updated", status: "done" } });
  expect(summarizeIssueCall(renamedAndClosed, { ...options, omitClosingStatus: true })).toBe(
    `Renamed to "Updated" in ${threadLink}`,
  );
  expect(summarizeIssueCall(renamedAndClosed, options)).toBe(
    `Renamed to "Updated", moved to Done in ${threadLink}`,
  );
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("produces no entry for bookkeeping-only updates", () => {
  expect(summarizeIssueCall(call({ changes: { noHandoff: true } }), options)).toBeNull();
  expect(summarizeIssueCall(call(), options)).toBeNull();
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("does not treat a checkbox-only edit as a description edit", () => {
  const summary = summarizeIssueCall(
    call({
      changes: {
        replaceOld: ["- [ ] alpha\n- [ ] beta"],
        replaceNew: ["- [x] alpha\n- [X] beta"],
      },
    }),
    options,
  );
  expect(summary).toBe(`Ticked 2 tasks in ${threadLink}\n\n- alpha\n- beta`);
  expect(summary).not.toContain("edited the description");

  expect(
    summarizeIssueCall(
      call({
        changes: { replaceOld: ["- [x] alpha"], replaceNew: ["- [ ] alpha"] },
      }),
      options,
    ),
  ).toBe(`Unticked 1 task in ${threadLink}\n\n- alpha`);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("reports both a task tick and a prose edit in the same replace pair", () => {
  const summary = summarizeIssueCall(
    call({
      changes: {
        replaceOld: ["- [ ] alpha\nOld prose"],
        replaceNew: ["- [x] alpha\nNew prose"],
      },
    }),
    options,
  );
  expect(summary).toContain(`Ticked 1 task, edited the description in ${threadLink}`);
  expect(summary).toContain("<details><summary>Description edit</summary>");
  expect(summary).toContain("Before:\n\n```markdown\n- [ ] alpha\nOld prose\n```");
  expect(summary).toContain("After:\n\n```markdown\n- [x] alpha\nNew prose\n```");
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("formats link changes with zban URLs", () => {
  const link = (key: string, lower = key.toLowerCase()) =>
    `[\`${key}\`](<zban:///tmp/project/${lower}>)`;

  expect(
    summarizeIssueCall(
      call({
        changes: {
          parent: "app-aaaaaa",
          addBlockedBy: ["app-bbbbbb", "APP-CCCCCC"],
          removeBlockedBy: ["app-dddddd"],
          addRelated: ["app-eeeeee"],
          removeRelated: ["app-ffffff"],
          discoveredFrom: "app-gggggg",
        },
      }),
      options,
    ),
  ).toBe(
    `Moved under ${link("app-aaaaaa")}, blocked by ${link("app-bbbbbb")}, ${link("APP-CCCCCC", "app-cccccc")}, unblocked from ${link("app-dddddd")}, linked to ${link("app-eeeeee")}, unlinked from ${link("app-ffffff")}, discovered from ${link("app-gggggg")} in ${threadLink}`,
  );

  expect(
    summarizeIssueCall(call({ changes: { noParent: true, noDiscoveredFrom: true } }), options),
  ).toBe(`Removed parent, removed discovery link in ${threadLink}`);

  expect(summarizeIssueCall(call({ changes: { parent: "not a key" } }), options)).toBe(
    `Moved under not a key in ${threadLink}`,
  );
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("describes metadata, title, body, append, and handoff changes", () => {
  const summary = summarizeIssueCall(
    call({
      changes: {
        title: "New [title] <x>",
        body: "## New body\n\nText",
        priority: "high",
        type: "bug",
        addTag: ["UI", "bug"],
        removeTag: ["old"],
        handoff: "Note\n\nMore",
      },
    }),
    options,
  );
  expect(summary).toContain(
    `Renamed to "New &#91;title&#93; &#60;x&#62;", rewrote the description, set priority to high, changed type to bug, tagged UI, bug, untagged old, left a handoff note in ${threadLink}`,
  );
  expect(summary).toContain(
    "<details><summary>New description</summary>\n\n```markdown\n## New body\n\nText\n```\n\n</details>",
  );
  expect(summary).toContain(
    "<details><summary>Handoff note</summary>\n\n```markdown\nNote\n\nMore\n```\n\n</details>",
  );

  expect(summarizeIssueCall(call({ changes: { append: "just text" } }), options)).toBe(
    `Added text in ${threadLink}\n\n<details><summary>Added text</summary>\n\n\`\`\`markdown\njust text\n\`\`\`\n\n</details>`,
  );

  expect(summarizeIssueCall(call({ changes: { append: "## Summary [x]" } }), options)).toContain(
    `Added Summary &#91;x&#93; in ${threadLink}`,
  );
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("folds long task lists with a cap", () => {
  const many = Array.from({ length: 22 }, (_, index) => `task-${index + 1}`);
  const replaceOld = many.map((task) => `- [ ] ${task}`).join("\n");
  const replaceNew = many.map((task) => `- [x] ${task}`).join("\n");
  const summary = summarizeIssueCall(
    call({ changes: { replaceOld: [replaceOld], replaceNew: [replaceNew] } }),
    options,
  );
  expect(summary).toContain(`Ticked 22 tasks in ${threadLink}`);
  expect(summary).toContain("<details><summary>Ticked tasks (22)</summary>");
  expect(summary).toContain("- task-20");
  expect(summary).not.toContain("- task-21");
  expect(summary).toContain("- … and 2 more");

  const six = Array.from({ length: 6 }, (_, index) => `- [ ] six-${index + 1}`).join("\n");
  const sixDone = Array.from({ length: 6 }, (_, index) => `- [x] six-${index + 1}`).join("\n");
  const sixSummary = summarizeIssueCall(
    call({ changes: { replaceOld: [six], replaceNew: [sixDone] } }),
    options,
  );
  expect(sixSummary).toContain("<details><summary>Ticked tasks (6)</summary>");
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("picks a fence longer than any backtick run inside folded text", () => {
  const summary = summarizeIssueCall(call({ changes: { body: "```\n</details>\n```" } }), options);
  expect(summary).toContain("````markdown\n```\n</details>\n```\n````");
  expect(summary?.endsWith("\n\n</details>")).toBe(true);

  const long = summarizeIssueCall(call({ changes: { body: "x".repeat(2000) } }), options);
  expect(long).toContain("…\n```");
  expect(long).not.toContain("x".repeat(1201));
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("recognizes OpenCode 2 prefixed zban tools and rejects other prefixed servers", () => {
  expect(zbanToolAction("t3u-1a2b3c4d-zban_create_issue", null)).toBe("create");
  expect(zbanToolAction("t3u-1a2b3c4d-zban_update_issue", null)).toBe("update");
  expect(zbanToolAction("t3u-1a2b3c4d-linear_update_issue", null)).toBeNull();
  expect(zbanToolAction("t3u-nothex00-zban_update_issue", null)).toBeNull();
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("matches zban checklist markers, ignores fenced code, and keeps reordered and duplicate transitions", () => {
  const diff = extractChecklistDiff(
    [
      "* [ ] Star task\n+ [ ] Plus task\n1. [ ] Numbered task\n```md\n- [ ] Fenced example\n```\n  ```md\n  - [ ] Indented fenced example\n  ```",
      "- [ ] Duplicate\n- [x] Duplicate",
      "- [ ] First\n- [ ] Second",
    ],
    [
      "* [x] Star task\n+ [x] Plus task\n1. [x] Numbered task\n```md\n- [x] Fenced example\n```\n  ```md\n  - [x] Indented fenced example\n  ```",
      "- [x] Duplicate\n- [ ] Duplicate",
      "- [ ] Second\n- [x] First",
    ],
  );
  expect(diff.ticked).toEqual(["Star task", "Plus task", "Numbered task", "Duplicate", "First"]);
  expect(diff.unticked).toEqual(["Duplicate"]);
  expect(diff.descriptionEdits).toHaveLength(2);
});

// @mara verifies REQ-ZBAN-ACTIVITY
it("reports explicitly cleared descriptions and bounds huge inline fields and lists", () => {
  const cleared = parseIssueToolCall(
    {
      id: "clear-1",
      threadId: ThreadId.make("thread-a"),
      status: "completed",
      updatedAt: "2026-12-01T10:00:00.000Z",
      completedAt: "2026-12-01T10:00:00.000Z",
      runModel: "gpt-6.3-astra",
      toolName: "zban.update_issue",
      toolSourceKey: "mcp:zban",
      inputJson: JSON.stringify({ id: "app-aaaaaa", body: "" }),
      outputJson: JSON.stringify({ id: "app-aaaaaa" }),
    },
    "app-aaaaaa",
  );
  expect(cleared?.changes.body).toBe("");
  expect(summarizeIssueCall(cleared!, options)).toBe(`Cleared the description in ${threadLink}`);

  const huge = summarizeIssueCall(
    call({
      changes: {
        title: `${"a".repeat(158)}😀${"b".repeat(50_000)}`,
        addTag: Array.from({ length: 15 }, (_, index) => `tag-${index + 1}`),
        addRelated: Array.from(
          { length: 12 },
          (_, index) => `app-0000${String(index).padStart(2, "0")}`,
        ),
      },
    }),
    options,
  );
  expect(huge).not.toBeNull();
  expect(huge!.length).toBeLessThan(2_000);
  expect(huge).toContain("… and 5 more");
  expect(huge).toContain("… and 2 more");
  // Ensure the emoji surrogate pair was not split into a lone surrogate.
  expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(huge!)).toBe(false);
});
