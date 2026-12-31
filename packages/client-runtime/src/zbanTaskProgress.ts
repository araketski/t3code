import { readFooterProgress } from "@t3tools/issue-tracker-zban/shared/generatedFooter";

/** Reads the task and child progress the server writes in a zban issue's generated footer. */
export function zbanIssueProgress(body: string) {
  return readFooterProgress(body);
}
