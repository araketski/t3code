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

/**
 * Reads the progress our server writes in the generated footer, positionally, so text the user
 * wrote elsewhere in the issue body is never counted.
 */
export function readFooterProgress(body: string): FooterProgress {
  const markerIndex = body.lastIndexOf(FOOTER_MARKER);
  if (markerIndex === -1) return { tasks: null, children: null };
  let footer = body.slice(markerIndex + FOOTER_MARKER.length);
  if (footer.startsWith(FOOTER_RULE)) footer = footer.slice(FOOTER_RULE.length);
  else if (footer.startsWith("\n\n")) footer = footer.slice(2);
  if (footer.length === 0) return { tasks: null, children: null };

  let tasks: FooterProgress["tasks"] = null;
  let remainder: string;
  const firstLineEnd = footer.indexOf("\n");
  const firstLine = firstLineEnd === -1 ? footer : footer.slice(0, firstLineEnd);
  const parsedTasks = parseTaskLine(firstLine);
  if (parsedTasks !== null) {
    tasks = parsedTasks;
    if (firstLineEnd === -1) return { tasks, children: null };
    const linksPrefix = `\n\n${LINKS_HEADING}`;
    remainder = footer.slice(firstLineEnd);
    if (!remainder.startsWith(linksPrefix)) return { tasks, children: null };
    remainder = remainder.slice(linksPrefix.length);
  } else {
    if (!footer.startsWith(LINKS_HEADING)) return { tasks: null, children: null };
    remainder = footer.slice(LINKS_HEADING.length);
  }

  const headingEnd = remainder.indexOf("\n");
  const headingLine = headingEnd === -1 ? remainder : remainder.slice(0, headingEnd);
  return { tasks, children: parseChildrenHeading(headingLine) };
}
