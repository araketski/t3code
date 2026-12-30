import { issueUrl, type IssueDetail, type IssueStatus } from "@convesoft/zban";

export interface LinkedIssueMeta {
  readonly id: string;
  readonly title: string;
  readonly status: IssueStatus;
  readonly state: "open" | "closed";
  readonly checklist: { readonly checked: number; readonly total: number };
}

export interface IssueRelations {
  readonly parent: string | null;
  readonly children: ReadonlyArray<string>;
  readonly blockedBy: ReadonlyArray<string>;
  readonly blocks: ReadonlyArray<string>;
  readonly related: ReadonlyArray<string>;
  readonly discoveredFrom: string | null;
  readonly discovered: ReadonlyArray<string>;
}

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
    parent: current.parent,
    children: dedupeKeys(reverseSource.children),
    blockedBy: dedupeKeys(current.blocked_by),
    blocks: dedupeKeys(reverseSource.blocks),
    related: dedupeKeys([...current.related, ...reverseSource.related_from]),
    discoveredFrom: current.discovered_from,
    discovered: dedupeKeys(reverseSource.discovered),
  };
}

export function referencedIssueKeys(relations: IssueRelations): ReadonlyArray<string> {
  const keys = [
    ...relations.children,
    ...(relations.parent === null ? [] : [relations.parent]),
    ...relations.blockedBy,
    ...relations.blocks,
    ...relations.related,
    ...(relations.discoveredFrom === null ? [] : [relations.discoveredFrom]),
    ...relations.discovered,
  ];
  return [...new Set(keys.map((key) => key.toLowerCase()))];
}

function taskProgress(checklist: LinkedIssueMeta["checklist"]): string {
  return checklist.total === 1
    ? `${checklist.checked} of 1 task`
    : `${checklist.checked} of ${checklist.total} tasks`;
}

function singleLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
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
      ? `(\`${meta.status}\`, ${taskProgress(meta.checklist)})`
      : `(\`${meta.status}\`)`;
  return `- [\`${meta.id}\`](${url}) ${singleLine(meta.title)} ${suffix}`;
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

  if (relations.children.length > 0) {
    const closed = relations.children.filter(
      (key) => linked.get(key.toLowerCase())?.state === "closed",
    ).length;
    const rows = relations.children.map((key) => formatRow(scope, key, linked, true));
    groups.push(
      `**Children** (${closed} of ${relations.children.length} closed)\n${rows.join("\n")}`,
    );
  }

  if (relations.parent !== null) {
    groups.push(`**Parent**\n${formatRow(scope, relations.parent, linked, false)}`);
  }

  if (relations.blockedBy.length > 0) {
    const rows = relations.blockedBy.map((key) => formatRow(scope, key, linked, false));
    groups.push(`**Blocked by**\n${rows.join("\n")}`);
  }

  if (relations.blocks.length > 0) {
    const rows = relations.blocks.map((key) => formatRow(scope, key, linked, false));
    groups.push(`**Blocks**\n${rows.join("\n")}`);
  }

  if (relations.related.length > 0) {
    const rows = relations.related.map((key) => formatRow(scope, key, linked, false));
    groups.push(`**Related**\n${rows.join("\n")}`);
  }

  if (relations.discoveredFrom !== null) {
    groups.push(
      `**Discovered from**\n${formatRow(scope, relations.discoveredFrom, linked, false)}`,
    );
  }

  if (relations.discovered.length > 0) {
    const rows = relations.discovered.map((key) => formatRow(scope, key, linked, false));
    groups.push(`**Discovered**\n${rows.join("\n")}`);
  }

  if (groups.length > 0) {
    footerParts.push(`## Links\n\n${groups.join("\n\n")}`);
  }

  if (footerParts.length === 0) return issue.body;

  const footer = footerParts.join("\n\n");
  if (issue.body.trim().length === 0) return footer;

  return `${issue.body.trimEnd()}\n\n---\n\n${footer}`;
}
