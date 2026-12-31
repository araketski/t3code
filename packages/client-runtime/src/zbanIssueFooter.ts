import {
  bodyWithoutFooter,
  readFooterLinks,
  readFooterProgress,
} from "@t3tools/issue-tracker-zban/shared/generatedFooter";

/** Reads the task and child progress the server writes in a zban issue's generated footer. */
export function zbanIssueProgress(body: string) {
  return readFooterProgress(body);
}

/** Reads the linked issues the server writes in a zban issue's generated footer, by relation. */
export function zbanIssueLinkGroups(body: string) {
  return readFooterLinks(body);
}

/** A zban issue's body as its author wrote it, for display beside the generated parts. */
export function zbanIssueAuthoredBody(body: string) {
  return bodyWithoutFooter(body);
}
