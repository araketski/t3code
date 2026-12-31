const CHILDREN_HEADING = /^\*\*Children\*\* \((\d+) of (\d+) closed\)$/;

export function formatChildrenHeading(closed: number, total: number): string {
  return `**Children** (${closed} of ${total} closed)`;
}

/** Reads the generated children-progress heading; the last match wins so a typed decoy cannot shadow the footer. */
export function readChildProgress(body: string): { closed: number; total: number } | null {
  let found: { closed: number; total: number } | null = null;
  for (const line of body.split("\n")) {
    const match = CHILDREN_HEADING.exec(line);
    if (match === null) continue;
    found = { closed: Number(match[1]), total: Number(match[2]) };
  }
  return found;
}
