/**
 * Who works on an issue, told by the threads it is linked to. zban names no people and keeps no
 * history, so an agent stands in for the assignee and each linked thread for a remark.
 */
import type { IssueActor, IssueComment, IssueState } from "@t3tools/contracts/issue";
import { formatModelSlugName } from "@t3tools/shared/model";
import { formatThreadLink } from "@t3tools/shared/threadLinks";

import type { LinkedThread } from "./ZbanThreads.ts";

/** A role's words while its run is active, once it ended, and as the name of what was cut short. */
const ROLES: ReadonlyMap<string | null, readonly [active: string, ended: string, noun: string]> =
  new Map([
    ["implementation", ["Working on it", "Worked on it", "Work"]],
    ["review", ["Reviewing", "Reviewed", "Review"]],
    ["research", ["Researching", "Researched", "Research"]],
    ["design", ["Designing", "Designed", "Design"]],
    ["test", ["Testing", "Tested", "Test"]],
  ]);

function remark({ role, run }: LinkedThread): string {
  const words = ROLES.get(role);
  if (words === undefined || run === null) return "Linked from";
  const [active, ended, noun] = words;
  if (run === "active") return `${active} in`;
  return run === "completed" ? `${ended} in` : `${noun} ${run} in`;
}

const agent = (name: string): IssueActor => ({ login: name, name: null, avatarUrl: null });

// @mara implements REQ-ZBAN-ACTIVITY
export function issueActivity(
  issue: {
    readonly state: IssueState;
    readonly closedAt: string | null;
    readonly projectFolderClosed?: boolean;
  },
  threads: ReadonlyArray<LinkedThread>,
): {
  readonly assignees: ReadonlyArray<IssueActor>;
  readonly comments: ReadonlyArray<IssueComment>;
} {
  const closed = issue.state.category === "closed";
  const assigneesClosed = closed && (issue.projectFolderClosed ?? true);
  const running = assigneesClosed ? [] : threads.filter(({ run }) => run === "active");
  const workers = running.filter(({ role }) => role === "implementation");
  const holders =
    workers.length > 0 ? workers : running.filter(({ role }) => ROLES.get(role) === undefined);
  return {
    assignees: [...new Set(holders.map(({ model }) => formatModelSlugName(model)))].map(agent),
    comments: [
      ...threads.map((thread) => ({
        id: thread.id,
        author: agent(formatModelSlugName(thread.model)),
        // Without a label, clients show the thread's current title.
        body: `${remark(thread)} ${formatThreadLink({ environmentId: null, threadId: thread.id })}`,
        createdAt: thread.linkedAt,
        url: null,
      })),
      ...(!closed || issue.closedAt === null
        ? []
        : [
            {
              id: "closed",
              author: agent("zban"),
              body: "Closed",
              createdAt: issue.closedAt,
              url: null,
            },
          ]),
    ].toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
  };
}
