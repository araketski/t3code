import { issueUrl, type IssueDetail, type IssueStatus } from "@convesoft/zban";

import { formatChildrenHeading } from "../shared/childProgress.ts";
import { statusName } from "./statusName.ts";

export interface LinkedIssueMeta {
  readonly id: string;
  readonly title: string;
  readonly status: IssueStatus;
  readonly state: "open" | "closed";
  readonly checklist: { readonly checked: number; readonly total: number };
}

export interface IssueRelations {
  readonly children: ReadonlyArray<string>;
  readonly parent: ReadonlyArray<string>;
  readonly blockedBy: ReadonlyArray<string>;
  readonly blocks: ReadonlyArray<string>;
  readonly related: ReadonlyArray<string>;
  readonly discoveredFrom: ReadonlyArray<string>;
  readonly discovered: ReadonlyArray<string>;
}

const RELATION_GROUPS: ReadonlyArray<{
  readonly field: keyof IssueRelations;
  readonly label: string;
  readonly includeTasks: boolean;
}> = [
  { field: "children", label: "Children", includeTasks: true },
  { field: "parent", label: "Parent", includeTasks: false },
  { field: "blockedBy", label: "Blocked by", includeTasks: false },
  { field: "blocks", label: "Blocks", includeTasks: false },
  { field: "related", label: "Related", includeTasks: false },
  { field: "discoveredFrom", label: "Discovered from", includeTasks: false },
  { field: "discovered", label: "Discovered", includeTasks: false },
];

function dedupeKeys(keys: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const key of keys) {
    const normalized = key.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(key);
  }
  return result;
}

export function collectIssueRelations(
  current: Pick<IssueDetail, "parent" | "blocked_by" | "related" | "discovered_from">,
  reverseSource: Pick<IssueDetail, "children" | "blocks" | "related_from" | "discovered">,
): IssueRelations {
  return {
    children: dedupeKeys(reverseSource.children),
    parent: current.parent === null ? [] : [current.parent],
    blockedBy: dedupeKeys(current.blocked_by),
    blocks: dedupeKeys(reverseSource.blocks),
    related: dedupeKeys([...current.related, ...reverseSource.related_from]),
    discoveredFrom: current.discovered_from === null ? [] : [current.discovered_from],
    discovered: dedupeKeys(reverseSource.discovered),
  };
}

export function referencedIssueKeys(relations: IssueRelations): ReadonlyArray<string> {
  const keys = RELATION_GROUPS.flatMap(({ field }) => relations[field]);
  return [...new Set(keys.map((key) => key.toLowerCase()))];
}

function taskProgress(checklist: LinkedIssueMeta["checklist"]): string {
  return checklist.total === 1
    ? `${checklist.checked} of 1 task`
    : `${checklist.checked} of ${checklist.total} tasks`;
}

export function escapeMarkdownTitle(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[&\\`*_[\]<>~$]/g, (char) => `&#${char.charCodeAt(0)};`);
}

function formatRow(
  scope: string,
  key: string,
  linked: ReadonlyMap<string, LinkedIssueMeta>,
  includeTasks: boolean,
): string {
  const meta = linked.get(key.toLowerCase());
  if (meta === undefined) return `- \`${key}\``;

  const url = issueUrl({ directory: scope, key: meta.id });
  const suffix =
    includeTasks && meta.checklist.total > 0
      ? `(${statusName(meta.status)}, ${taskProgress(meta.checklist)})`
      : `(${statusName(meta.status)})`;
  return `- [\`${meta.id}\`](<${url}>) ${escapeMarkdownTitle(meta.title)} ${suffix}`;
}

// @mara implements REQ-ZBAN-ISSUES
export function formatIssueBody(input: {
  readonly scope: string;
  readonly issue: Pick<IssueDetail, "body" | "type" | "checklist">;
  readonly relations: IssueRelations;
  readonly linked: ReadonlyMap<string, LinkedIssueMeta>;
}): string {
  const { scope, issue, relations, linked } = input;
  const footerParts: string[] = [];

  if (issue.checklist.total > 0) {
    footerParts.push(`**Tasks:** ${taskProgress(issue.checklist)}`);
  }

  const groups: string[] = [];
  for (const { field, label, includeTasks } of RELATION_GROUPS) {
    const keys = relations[field];
    if (keys.length === 0) continue;
    let heading = `**${label}**`;
    if (field === "children" && keys.every((key) => linked.has(key.toLowerCase()))) {
      const closed = keys.filter((key) => linked.get(key.toLowerCase())?.state === "closed").length;
      heading = formatChildrenHeading(closed, keys.length);
    }
    const rows = keys.map((key) => formatRow(scope, key, linked, includeTasks));
    groups.push(`${heading}\n${rows.join("\n")}`);
  }

  if (groups.length > 0) {
    footerParts.push(`## Links\n\n${groups.join("\n\n")}`);
  }

  if (footerParts.length === 0) return issue.body;

  const footer = footerParts.join("\n\n");
  if (issue.body.trim().length === 0) return footer;

  return `${issue.body.trimEnd()}\n\n---\n\n${footer}`;
}
