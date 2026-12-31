export const FOOTER_MARKER = "<!-- zban-footer -->";
export const FOOTER_RULE = "\n\n---\n\n";

const LINKS_HEADING = "## Links\n\n";
const TASK_LINE = /^\*\*Tasks:\*\* (\d+) of (\d+) (task|tasks)$/;
const CHILDREN_HEADING = /^\*\*Children\*\* \((\d+) of (\d+) closed\)$/;

export interface FooterProgress {
  readonly tasks: { readonly done: number; readonly total: number } | null;
  readonly children: { readonly closed: number; readonly total: number } | null;
}

export function taskProgress(checklist: {
  readonly checked: number;
  readonly total: number;
}): string {
  return checklist.total === 1
    ? `${checklist.checked} of 1 task`
    : `${checklist.checked} of ${checklist.total} tasks`;
}

export function formatTaskLine(checklist: {
  readonly checked: number;
  readonly total: number;
}): string {
  return `**Tasks:** ${taskProgress(checklist)}`;
}

export function formatChildrenHeading(closed: number, total: number): string {
  return `**Children** (${closed} of ${total} closed)`;
}

function parseTaskLine(line: string): { readonly done: number; readonly total: number } | null {
  const match = TASK_LINE.exec(line);
  if (match === null) return null;
  const done = Number(match[1]);
  const total = Number(match[2]);
  if (total === 0 || done > total) return null;
  if (line !== formatTaskLine({ checked: done, total })) return null;
  return { done, total };
}

function parseChildrenHeading(
  line: string,
): { readonly closed: number; readonly total: number } | null {
  const match = CHILDREN_HEADING.exec(line);
  if (match === null) return null;
  const closed = Number(match[1]);
  const total = Number(match[2]);
  if (total === 0 || closed > total) return null;
  if (line !== formatChildrenHeading(closed, total)) return null;
  return { closed, total };
}

/** The task line and the Links part of the generated footer, found by position after the marker. */
function footerParts(body: string): {
  readonly tasks: { readonly done: number; readonly total: number } | null;
  readonly links: string | null;
} | null {
  const markerIndex = body.lastIndexOf(FOOTER_MARKER);
  if (markerIndex === -1) return null;
  let footer = body.slice(markerIndex + FOOTER_MARKER.length);
  if (footer.startsWith(FOOTER_RULE)) footer = footer.slice(FOOTER_RULE.length);
  else if (footer.startsWith("\n\n")) footer = footer.slice(2);
  const lineEnd = footer.indexOf("\n");
  const firstLine = lineEnd === -1 ? footer : footer.slice(0, lineEnd);
  const tasks = parseTaskLine(firstLine);
  const rest = tasks === null ? footer : footer.slice(firstLine.length);
  const prefix = tasks === null ? LINKS_HEADING : `\n\n${LINKS_HEADING}`;
  return { tasks, links: rest.startsWith(prefix) ? rest.slice(prefix.length) : null };
}

/**
 * Reads the progress our server writes in the generated footer, positionally, so text the user
 * wrote elsewhere in the issue body is never counted.
 */
export function readFooterProgress(body: string): FooterProgress {
  const parts = footerParts(body);
  if (parts === null) return { tasks: null, children: null };
  if (parts.links === null) return { tasks: parts.tasks, children: null };
  const headingEnd = parts.links.indexOf("\n");
  const headingLine = headingEnd === -1 ? parts.links : parts.links.slice(0, headingEnd);
  return { tasks: parts.tasks, children: parseChildrenHeading(headingLine) };
}

export type FooterLinkState =
  | { readonly category: "open"; readonly name: string }
  | { readonly category: "closed"; readonly name: string; readonly closeReason: string };

export interface FooterLink {
  readonly key: string;
  /** Null for a key the server could not find. */
  readonly url: string | null;
  readonly title: string | null;
  readonly state: FooterLinkState | null;
  readonly tasks: { readonly done: number; readonly total: number } | null;
}

export interface FooterLinkGroup {
  /** The server's English label, such as `Children` or `Blocked by`. */
  readonly label: string;
  readonly links: ReadonlyArray<FooterLink>;
}

const STATE_NAMES: Record<string, FooterLinkState> = {
  Draft: { category: "open", name: "Draft" },
  "To do": { category: "open", name: "To do" },
  "In progress": { category: "open", name: "In progress" },
  Done: { category: "closed", name: "Done", closeReason: "completed" },
  Cancelled: { category: "closed", name: "Cancelled", closeReason: "cancelled" },
};
const GROUP_HEADING = /^\*\*([^*]+)\*\*(?: \(\d+ of \d+ closed\))?$/;
const LINK_ROW =
  /^- \[`([^`]+)`\]\(<([^>]+)>\) (.*) \((Draft|To do|In progress|Done|Cancelled)(?:, (\d+) of (\d+) tasks?)?\)$/;
const BARE_ROW = /^- `([^`]+)`$/;

function parseLinkRow(line: string): FooterLink | null {
  const row = LINK_ROW.exec(line);
  if (row !== null) {
    const [, key, url, title, stateName, done, total] = row;
    return {
      key: key!,
      url: url!,
      title: title!.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code))),
      state: STATE_NAMES[stateName!]!,
      tasks: total === undefined ? null : { done: Number(done), total: Number(total) },
    };
  }
  const bare = BARE_ROW.exec(line);
  return bare === null ? null : { key: bare[1]!, url: null, title: null, state: null, tasks: null };
}

/**
 * Reads the linked issues our server writes in the generated footer. Anything that does not have
 * the generated shape yields no groups, so the user's own text never becomes a link.
 */
export function readFooterLinks(body: string): ReadonlyArray<FooterLinkGroup> {
  const links = footerParts(body)?.links;
  if (links === null || links === undefined) return [];
  const groups: FooterLinkGroup[] = [];
  for (const block of links.split("\n\n")) {
    const [heading = "", ...rows] = block.split("\n");
    const label = GROUP_HEADING.exec(heading)?.[1];
    const parsed = rows.map(parseLinkRow);
    if (label === undefined || parsed.length === 0 || parsed.some((row) => row === null)) return [];
    groups.push({ label, links: parsed as ReadonlyArray<FooterLink> });
  }
  return groups;
}

/** The issue body as its author wrote it, without the footer our server generates. */
export function bodyWithoutFooter(body: string): string {
  const markerIndex = body.lastIndexOf(FOOTER_MARKER);
  return markerIndex === -1 ? body : body.slice(0, markerIndex).trimEnd();
}
