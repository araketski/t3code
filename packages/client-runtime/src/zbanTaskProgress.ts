import { readChildProgress } from "@t3tools/issue-tracker-zban/shared/childProgress";

const CHECKBOX_LINE = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](\s+)(.+)$/;
const FENCE_OPEN = /^\s*(`{3,}|~{3,})/;

/**
 * Counts a zban issue body's Markdown checkboxes the way zban counts them, skipping fenced code
 * blocks so an example inside one is not a task.
 */
export function zbanTaskProgress(body: string): { readonly done: number; readonly total: number } {
  let done = 0;
  let total = 0;
  let fenceChar: "`" | "~" | null = null;
  let fenceLength = 0;
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (fenceChar !== null) {
      if (trimmed.length >= fenceLength && [...trimmed].every((c) => c === fenceChar)) {
        fenceChar = null;
        fenceLength = 0;
      }
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open !== null) {
      const marker = open[1]!;
      const char = marker[0] as "`" | "~";
      if (char === "~" || !line.slice(open[0].length).includes("`")) {
        fenceChar = char;
        fenceLength = marker.length;
        continue;
      }
    }
    const match = CHECKBOX_LINE.exec(line);
    if (match === null) continue;
    total += 1;
    if (match[2] !== " ") done += 1;
  }
  return { done, total };
}

/** Reads the closed-children count the server writes for an epic whose children were all found. */
export function zbanChildProgress(
  body: string,
): { readonly closed: number; readonly total: number } | null {
  return readChildProgress(body);
}
