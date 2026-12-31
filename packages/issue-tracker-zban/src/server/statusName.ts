import type { IssueStatus } from "@convesoft/zban";

const STATUS_NAMES: Record<IssueStatus, string> = {
  draft: "Draft",
  todo: "To do",
  "in-progress": "In progress",
  done: "Done",
  cancelled: "Cancelled",
};

// @mara implements REQ-ZBAN-ISSUES
export function statusName(status: string): string {
  return STATUS_NAMES[status as IssueStatus] ?? status;
}
