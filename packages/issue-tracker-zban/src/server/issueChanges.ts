import { isIssueKey, issueUrl } from "@convesoft/zban";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { formatThreadLink } from "@t3tools/shared/threadLinks";

import { escapeMarkdownTitle } from "./issueBody.ts";
import { statusName } from "./statusName.ts";
import type { IssueToolCall, IssueToolChanges } from "./ZbanThreads.ts";

export interface RawIssueToolRow {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly status: string;
  readonly updatedAt: string;
  readonly completedAt: string | null;
  readonly runModel: string | null;
  readonly toolName: string | null;
  readonly toolSourceKey: string | null;
  readonly inputJson: string | null;
  readonly outputJson: string | null;
}

export function isClosingStatus(status: string | null): boolean {
  return status === "done" || status === "cancelled";
}

export function zbanToolAction(
  toolName: string | null,
  toolSourceKey: string | null,
): "create" | "update" | null {
  if (toolName === null) return null;
  for (const action of ["create", "update"] as const) {
    const operation = `${action}_issue`;
    const bySource =
      toolSourceKey === "mcp:zban" && new RegExp(`(?:^|[._:/-])${operation}$`, "i").test(toolName);
    const byName = new RegExp(`^(?:mcp__|t3u-[0-9a-f]{8}-)?zban[._:/-]+${operation}$`, "i").test(
      toolName,
    );
    if (bySource || byName) return action;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type JsonParse = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

function tryParseJson(text: string): JsonParse {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function parseInputObject(inputJson: string | null): Record<string, unknown> | null {
  if (inputJson === null) return null;
  const parsed = tryParseJson(inputJson);
  return parsed.ok && isRecord(parsed.value) ? parsed.value : null;
}

// Unwraps Codex objects, Claude { structuredContent, content }, and Antigravity JSON strings.
function parseOutput(outputJson: string | null): {
  readonly failed: boolean;
  readonly record: Record<string, unknown> | null;
} {
  if (outputJson === null) return { failed: false, record: null };
  const trimmed = outputJson.trim();
  if (trimmed.length === 0) return { failed: false, record: null };
  if (trimmed.startsWith("Error:")) return { failed: true, record: null };
  const first = tryParseJson(trimmed);
  if (!first.ok) return { failed: false, record: null };
  let value: unknown = first.value;
  if (typeof value === "string") {
    const inner = value.trim();
    if (inner.startsWith("Error:")) return { failed: true, record: null };
    const second = tryParseJson(inner);
    if (!second.ok) return { failed: false, record: null };
    value = second.value;
    if (typeof value === "string" && value.trim().startsWith("Error:")) {
      return { failed: true, record: null };
    }
  }
  if (!isRecord(value)) return { failed: false, record: null };
  if (value.isError === true) return { failed: true, record: null };
  if ("error" in value && value.error != null) return { failed: true, record: null };
  if (typeof value.content === "string" && value.content.trimStart().startsWith("Error:")) {
    return { failed: true, record: null };
  }
  let record: Record<string, unknown>;
  if (isRecord(value.structuredContent)) {
    record = value.structuredContent;
  } else if (typeof value.content === "string") {
    const content = tryParseJson(value.content);
    record = content.ok && isRecord(content.value) ? content.value : value;
  } else {
    record = value;
  }
  if ("error" in record && record.error != null) return { failed: true, record: null };
  return { failed: false, record };
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function trimmedField(record: Record<string, unknown>, key: string): string | null {
  return nonEmptyString(record[key]);
}

function textField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function booleanField(record: Record<string, unknown>, key: string): boolean {
  return record[key] === true;
}

function stringList(
  record: Record<string, unknown>,
  key: string,
  trim: boolean,
): ReadonlyArray<string> {
  const value = record[key];
  if (!Array.isArray(value)) return [];
  const strings = value.filter((entry): entry is string => typeof entry === "string");
  if (!trim) return strings;
  return strings.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}

function extractChanges(input: Record<string, unknown>): IssueToolChanges {
  return {
    title: trimmedField(input, "title"),
    status: trimmedField(input, "status"),
    type: trimmedField(input, "type"),
    priority: trimmedField(input, "priority"),
    parent: trimmedField(input, "parent"),
    noParent: booleanField(input, "no_parent"),
    discoveredFrom: trimmedField(input, "discovered_from"),
    noDiscoveredFrom: booleanField(input, "no_discovered_from"),
    addBlockedBy: stringList(input, "add_blocked_by", true),
    removeBlockedBy: stringList(input, "remove_blocked_by", true),
    addRelated: stringList(input, "add_related", true),
    removeRelated: stringList(input, "remove_related", true),
    addTag: stringList(input, "add_tag", true),
    removeTag: stringList(input, "remove_tag", true),
    append: textField(input, "append"),
    body: typeof input.body === "string" ? input.body : null,
    replaceOld: stringList(input, "replace_old", false),
    replaceNew: stringList(input, "replace_new", false),
    handoff: textField(input, "handoff"),
    noHandoff: booleanField(input, "no_handoff"),
  };
}

// @mara implements REQ-ZBAN-ACTIVITY
export function parseIssueToolCall(row: RawIssueToolRow, targetKey: string): IssueToolCall | null {
  if (row.status !== "completed") return null;
  const action = zbanToolAction(row.toolName, row.toolSourceKey);
  if (action === null) return null;
  const input = parseInputObject(row.inputJson);
  if (input === null) return null;
  const output = parseOutput(row.outputJson);
  if (output.failed) return null;
  const outputId = output.record === null ? null : nonEmptyString(output.record.id);
  const outputClosedAt = output.record === null ? null : nonEmptyString(output.record.closed_at);
  const normalized = targetKey.trim().toLowerCase();
  if (action === "create") {
    if (outputId === null || outputId.toLowerCase() !== normalized) return null;
  } else {
    const inputId = nonEmptyString(input.id);
    if (inputId === null || inputId.toLowerCase() !== normalized) return null;
    if (outputId !== null && outputId.toLowerCase() !== normalized) return null;
  }
  const at =
    row.completedAt !== null && row.completedAt.trim().length > 0 ? row.completedAt : row.updatedAt;
  return {
    id: row.id,
    threadId: row.threadId,
    model: row.runModel,
    at,
    action,
    changes: extractChanges(input),
    outputClosedAt,
  };
}

const CHECKBOX_LINE = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](\s+)(.+)$/;
const FENCE_OPEN = /^\s*(`{3,}|~{3,})/;

type ChecklistEntry = {
  readonly checked: boolean;
  readonly label: string;
  readonly normalized: string;
};

function parseChecklistLines(lines: ReadonlyArray<string>): ReadonlyArray<ChecklistEntry | null> {
  let fenceChar: "`" | "~" | null = null;
  let fenceLength = 0;
  return lines.map((line) => {
    const trimmed = line.trim();
    if (fenceChar !== null) {
      if (trimmed.length >= fenceLength && [...trimmed].every((c) => c === fenceChar)) {
        fenceChar = null;
        fenceLength = 0;
      }
      return null;
    }
    const open = FENCE_OPEN.exec(line);
    if (open !== null) {
      const marker = open[1]!;
      const char = marker[0] as "`" | "~";
      if (char === "~" || !line.slice(open[0].length).includes("`")) {
        fenceChar = char;
        fenceLength = marker.length;
        return null;
      }
    }
    const match = CHECKBOX_LINE.exec(line);
    if (match === null) return null;
    const checked = match[2] !== " ";
    return {
      checked,
      label: match[4]!.trim(),
      normalized: `${match[1]}[ ]${match[3]}${match[4]}`,
    };
  });
}

function countByLabel(
  entries: ReadonlyArray<ChecklistEntry | null>,
  checked: boolean,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry === null || entry.checked !== checked) continue;
    counts.set(entry.label, (counts.get(entry.label) ?? 0) + 1);
  }
  return counts;
}

function collectBagTransitions(
  oldEntries: ReadonlyArray<ChecklistEntry | null>,
  newEntries: ReadonlyArray<ChecklistEntry | null>,
  ticked: string[],
  unticked: string[],
): void {
  const oldChecked = countByLabel(oldEntries, true);
  const oldUnchecked = countByLabel(oldEntries, false);
  const newChecked = countByLabel(newEntries, true);
  const newUnchecked = countByLabel(newEntries, false);
  const labels = new Set<string>();
  for (const entry of newEntries) if (entry !== null) labels.add(entry.label);
  for (const entry of oldEntries) if (entry !== null) labels.add(entry.label);
  for (const label of labels) {
    const checkedDelta = (newChecked.get(label) ?? 0) - (oldChecked.get(label) ?? 0);
    const uncheckedDelta = (newUnchecked.get(label) ?? 0) - (oldUnchecked.get(label) ?? 0);
    const tickedCount = Math.min(Math.max(0, checkedDelta), Math.max(0, -uncheckedDelta));
    for (let i = 0; i < tickedCount; i += 1) ticked.push(label);
    const untickedCount = Math.min(Math.max(0, uncheckedDelta), Math.max(0, -checkedDelta));
    for (let i = 0; i < untickedCount; i += 1) unticked.push(label);
  }
}

export function extractChecklistDiff(
  replaceOld: ReadonlyArray<string>,
  replaceNew: ReadonlyArray<string>,
): {
  readonly ticked: ReadonlyArray<string>;
  readonly unticked: ReadonlyArray<string>;
  readonly descriptionEdits: ReadonlyArray<{
    readonly oldText: string;
    readonly newText: string;
  }>;
} {
  const ticked: string[] = [];
  const unticked: string[] = [];
  const descriptionEdits: { oldText: string; newText: string }[] = [];
  const pairCount = Math.min(replaceOld.length, replaceNew.length);
  for (let index = 0; index < pairCount; index += 1) {
    const oldText = replaceOld[index]!;
    const newText = replaceNew[index]!;
    const oldLines = oldText.split("\n");
    const newLines = newText.split("\n");
    const oldEntries = parseChecklistLines(oldLines);
    const newEntries = parseChecklistLines(newLines);
    if (oldLines.length === newLines.length) {
      let hasOtherEdit = false;
      const unmatchedOld: Array<ChecklistEntry | null> = [];
      const unmatchedNew: Array<ChecklistEntry | null> = [];
      for (let lineIndex = 0; lineIndex < oldLines.length; lineIndex += 1) {
        if (oldLines[lineIndex] === newLines[lineIndex]) continue;
        const before = oldEntries[lineIndex] ?? null;
        const after = newEntries[lineIndex] ?? null;
        if (
          before !== null &&
          after !== null &&
          before.normalized === after.normalized &&
          before.checked !== after.checked
        ) {
          if (after.checked) ticked.push(after.label);
          else unticked.push(after.label);
        } else {
          hasOtherEdit = true;
          unmatchedOld.push(before);
          unmatchedNew.push(after);
        }
      }
      if (hasOtherEdit) {
        collectBagTransitions(unmatchedOld, unmatchedNew, ticked, unticked);
        descriptionEdits.push({ oldText, newText });
      }
      continue;
    }
    collectBagTransitions(oldEntries, newEntries, ticked, unticked);
    descriptionEdits.push({ oldText, newText });
  }
  return { ticked, unticked, descriptionEdits };
}

function boundedText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const cut = Math.max(0, maxChars - 1);
  const code = cut > 0 ? text.charCodeAt(cut - 1) : 0;
  const end = code >= 0xd800 && code <= 0xdbff ? cut - 1 : cut;
  return `${text.slice(0, end)}…`;
}

function boundedInline(text: string, maxChars: number): string {
  return escapeMarkdownTitle(boundedText(text.replace(/\s+/g, " ").trim(), maxChars));
}

function fencedBlock(lang: string, text: string, maxChars: number): string {
  const bounded = boundedText(text, maxChars);
  let longest = 0;
  for (const run of bounded.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${bounded}\n${fence}`;
}

function taskList(items: ReadonlyArray<string>, label: string): string {
  const shown = items.slice(0, 20);
  const lines = shown.map((item) => `- ${boundedInline(item, 200)}`);
  if (items.length > shown.length) lines.push(`- … and ${items.length - shown.length} more`);
  const list = lines.join("\n");
  if (items.length <= 5) return list;
  return `<details><summary>${label} (${items.length})</summary>\n\n${list}\n\n</details>`;
}

function issueLink(scope: string, key: string): string {
  const lower = key.toLowerCase();
  if (isIssueKey(lower)) return `[\`${key}\`](<${issueUrl({ directory: scope, key: lower })}>)`;
  return boundedInline(key, 60);
}

function boundedList(
  items: ReadonlyArray<string>,
  format: (item: string) => string,
  limit = 10,
): string {
  const shown = items.slice(0, limit).map(format);
  const remaining = items.length - shown.length;
  return remaining > 0 ? `${shown.join(", ")}, … and ${remaining} more` : shown.join(", ");
}

function linkList(scope: string, keys: ReadonlyArray<string>): string {
  return boundedList(keys, (key) => issueLink(scope, key));
}

function firstHeading(text: string): string | null {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const match = /^#{1,6}\s+(.+)$/.exec(trimmed);
    return match === null ? null : boundedInline(match[1]!, 120);
  }
  return null;
}

// @mara implements REQ-ZBAN-ACTIVITY
export function summarizeIssueCall(
  call: IssueToolCall,
  options: { readonly scope: string; readonly omitClosingStatus: boolean },
): string | null {
  const threadLink = formatThreadLink({ environmentId: null, threadId: call.threadId });
  if (call.action === "create") return `Created in ${threadLink}`;

  const { changes } = call;
  const { scope } = options;
  const clauses: string[] = [];
  const details: string[] = [];

  const diff = extractChecklistDiff(changes.replaceOld, changes.replaceNew);
  if (diff.ticked.length > 0) {
    clauses.push(`ticked ${diff.ticked.length} ${diff.ticked.length === 1 ? "task" : "tasks"}`);
    details.push(taskList(diff.ticked, "Ticked tasks"));
  }
  if (diff.unticked.length > 0) {
    clauses.push(
      `unticked ${diff.unticked.length} ${diff.unticked.length === 1 ? "task" : "tasks"}`,
    );
    details.push(taskList(diff.unticked, "Unticked tasks"));
  }
  if (changes.title !== null) {
    clauses.push(`renamed to "${boundedInline(changes.title, 160)}"`);
  }
  if (changes.append !== null) {
    const heading = firstHeading(changes.append);
    clauses.push(heading === null ? "added text" : `added ${heading}`);
    details.push(
      `<details><summary>${heading ?? "Added text"}</summary>\n\n${fencedBlock("markdown", changes.append, 1200)}\n\n</details>`,
    );
  }
  if (diff.descriptionEdits.length > 0) {
    clauses.push("edited the description");
    const blocks = diff.descriptionEdits
      .slice(0, 3)
      .map(
        (edit) =>
          `Before:\n\n${fencedBlock("markdown", edit.oldText, 600)}\n\nAfter:\n\n${fencedBlock("markdown", edit.newText, 600)}`,
      );
    const remaining = diff.descriptionEdits.length - 3;
    if (remaining > 0) blocks.push(`… and ${remaining} more`);
    details.push(
      `<details><summary>Description edit</summary>\n\n${blocks.join("\n\n")}\n\n</details>`,
    );
  }
  if (changes.body !== null) {
    if (changes.body.trim().length === 0) {
      clauses.push("cleared the description");
    } else {
      clauses.push("rewrote the description");
      details.push(
        `<details><summary>New description</summary>\n\n${fencedBlock("markdown", changes.body, 1200)}\n\n</details>`,
      );
    }
  }
  if (changes.parent !== null) clauses.push(`moved under ${issueLink(scope, changes.parent)}`);
  if (changes.noParent) clauses.push("removed parent");
  if (changes.addBlockedBy.length > 0) {
    clauses.push(`blocked by ${linkList(scope, changes.addBlockedBy)}`);
  }
  if (changes.removeBlockedBy.length > 0) {
    clauses.push(`unblocked from ${linkList(scope, changes.removeBlockedBy)}`);
  }
  if (changes.addRelated.length > 0) {
    clauses.push(`linked to ${linkList(scope, changes.addRelated)}`);
  }
  if (changes.removeRelated.length > 0) {
    clauses.push(`unlinked from ${linkList(scope, changes.removeRelated)}`);
  }
  if (changes.discoveredFrom !== null) {
    clauses.push(`discovered from ${issueLink(scope, changes.discoveredFrom)}`);
  }
  if (changes.noDiscoveredFrom) clauses.push("removed discovery link");
  if (changes.priority !== null) {
    clauses.push(`set priority to ${boundedInline(changes.priority, 40)}`);
  }
  if (changes.type !== null) {
    clauses.push(`changed type to ${boundedInline(changes.type, 40)}`);
  }
  if (changes.addTag.length > 0) {
    clauses.push(`tagged ${boundedList(changes.addTag, (tag) => boundedInline(tag, 60))}`);
  }
  if (changes.removeTag.length > 0) {
    clauses.push(`untagged ${boundedList(changes.removeTag, (tag) => boundedInline(tag, 60))}`);
  }
  if (changes.handoff !== null) {
    clauses.push("left a handoff note");
    details.push(
      `<details><summary>Handoff note</summary>\n\n${fencedBlock("markdown", changes.handoff, 1200)}\n\n</details>`,
    );
  }
  if (changes.status !== null && !(options.omitClosingStatus && isClosingStatus(changes.status))) {
    clauses.push(`moved to ${boundedInline(statusName(changes.status), 40)}`);
  }

  if (clauses.length === 0) return null;
  const summary = clauses.join(", ");
  const sentence = `${summary.charAt(0).toUpperCase()}${summary.slice(1)} in ${threadLink}`;
  return details.length === 0 ? sentence : `${sentence}\n\n${details.join("\n\n")}`;
}
