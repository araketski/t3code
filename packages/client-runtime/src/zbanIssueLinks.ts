import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  IssueTrackerKind,
  issueTrackerBindingScopes,
  type IssueRef,
  type IssueTrackerConnectionList,
} from "@t3tools/contracts/issue";

const ZBAN_KIND = IssueTrackerKind.make("zban");
const ZBAN_HOST = "zban";
const ZBAN_PROTOCOL = "zban:";

/** The form of a key only: words such as `dev-server` have it too, so the server decides. */
const KEY_FORM = "[a-z][a-z0-9]{0,7}-[0-9a-hjkmnp-tv-z]{6}";
const KEY = new RegExp(`^${KEY_FORM}$`);

export const isZbanIssueKeyForm = (text: string): boolean => KEY.test(text);

/** Whether `href` claims to be a zban link. No browser or program may be handed one. */
export const isZbanIssueLink = (href: string): boolean =>
  href.slice(0, ZBAN_PROTOCOL.length).toLowerCase() === ZBAN_PROTOCOL;

/** The start of a folder's links, spelled the way zban spells them. */
const folderLink = (folder: string) =>
  `${ZBAN_PROTOCOL}//${folder.split("/").map(encodeURIComponent).join("/")}/`;

/** The links a key can mean in a project: one for each zban folder the project reads. */
export function zbanIssueLinks(
  key: string,
  projectId: ProjectId,
  trackers: IssueTrackerConnectionList,
): ReadonlyArray<string> {
  const binding = trackers.bindings[projectId];
  return binding?.tracker === ZBAN_KIND
    ? issueTrackerBindingScopes(binding).map((folder) => `${folderLink(folder)}${key}`)
    : [];
}

/**
 * The issue a zban link names, read through a project bound to its folder, else through any project,
 * as zban needs no credential. Only a folder that the server offers resolves, so a link reaches no
 * other place on its disk.
 */
export function resolveZbanIssueLink<Project extends { readonly id: ProjectId }>(
  url: string,
  projects: ReadonlyArray<Project>,
  trackers: IssueTrackerConnectionList,
  preferredProjectId: string | undefined,
): { readonly project: Project; readonly ref: IssueRef } | null {
  const folder = trackers.trackers
    .find(({ tracker }) => tracker === ZBAN_KIND)
    ?.scopes.find(({ key }) => {
      const prefix = folderLink(key);
      return url.startsWith(prefix) && KEY.test(url.slice(prefix.length));
    })?.key;
  if (folder === undefined) return null;
  const own = projects.filter(({ id }) => {
    const binding = trackers.bindings[id];
    return binding?.tracker === ZBAN_KIND && issueTrackerBindingScopes(binding).includes(folder);
  });
  const candidates = own.length > 0 ? own : projects;
  const project = candidates.find(({ id }) => id === preferredProjectId) ?? candidates[0];
  if (project === undefined) return null;
  return {
    project,
    ref: {
      projectId: project.id,
      tracker: ZBAN_KIND,
      host: ZBAN_HOST,
      scope: folder,
      key: url.slice(folderLink(folder).length).toUpperCase(),
    },
  };
}
