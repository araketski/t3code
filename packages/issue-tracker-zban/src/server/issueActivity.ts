/**
 * Who works on an issue, told by the threads it is linked to and the recorded calls they made.
 * zban names no people and keeps no history, so an agent stands in for the assignee, each linked
 * thread for a remark, and each recorded MCP call for the change it made.
 */
import type {
  IssueActor,
  IssueComment,
  IssueLinkedPullRequest,
  IssueState,
} from "@t3tools/contracts/issue";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { formatModelSlugName } from "@t3tools/shared/model";
import { formatThreadLink } from "@t3tools/shared/threadLinks";

import { isClosingStatus, summarizeIssueCall } from "./issueChanges.ts";
import type { IssueToolCall, LinkedThread, LinkedThreadPullRequest } from "./ZbanThreads.ts";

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

const MAX_CALL_ENTRIES = 200;
const MAX_LINKED_PULL_REQUESTS = 50;

interface Entry {
  readonly comment: IssueComment;
  readonly sortAt: number;
  readonly order: number;
}

const hasSnapshot = (pr: LinkedThreadPullRequest): boolean =>
  pr.state !== null || pr.title !== null;

const isBetterSnapshot = (
  candidate: LinkedThreadPullRequest,
  current: LinkedThreadPullRequest,
): boolean => {
  const candidateHasSnapshot = hasSnapshot(candidate);
  if (candidateHasSnapshot !== hasSnapshot(current)) return candidateHasSnapshot;
  if (candidateHasSnapshot) {
    const candidateSyncedAt = Date.parse(candidate.syncedAt ?? candidate.linkedAt);
    const currentSyncedAt = Date.parse(current.syncedAt ?? current.linkedAt);
    if (candidateSyncedAt !== currentSyncedAt) return candidateSyncedAt > currentSyncedAt;
  }
  return Date.parse(candidate.linkedAt) > Date.parse(current.linkedAt);
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// @mara implements REQ-ZBAN-ACTIVITY
export function issueLinkedPullRequests(
  key: string,
  threads: ReadonlyArray<LinkedThread>,
  issueBody = "",
): ReadonlyArray<IssueLinkedPullRequest> {
  const escaped = escapeRegExp(key.trim().toLowerCase());
  const matcher =
    escaped.length > 0 ? new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i") : null;
  const body = issueBody.toLowerCase();
  const namesKey = (text: string): boolean => matcher !== null && matcher.test(text);
  const mentionsKey = (pr: LinkedThreadPullRequest): boolean =>
    (pr.title !== null && namesKey(pr.title)) ||
    (pr.headBranch !== null && namesKey(pr.headBranch));

  const keysByNumber = new Map<number, Set<string>>();
  for (const thread of threads) {
    for (const pr of thread.pullRequests) {
      const keys = keysByNumber.get(pr.number) ?? new Set<string>();
      keys.add(pr.key);
      keysByNumber.set(pr.number, keys);
    }
  }
  const namesUrl = (pr: LinkedThreadPullRequest): boolean => {
    const url = pr.url.trim().toLowerCase().replace(/\/+$/, "");
    if (url.length === 0) return false;
    return new RegExp(`${escapeRegExp(url)}(?![0-9a-z])`).test(body);
  };
  // A Markdown link target such as `(#3)` is an anchor, never a pull request.
  const prose = body.replace(/\]\([^)\s]*\)/g, "]");
  const namesNumber = (pr: LinkedThreadPullRequest): boolean =>
    keysByNumber.get(pr.number)?.size === 1 &&
    new RegExp(`(?<![\\w/#&])#${pr.number}(?![\\w-]|\\.\\d)`).test(prose);
  const namesPullRequest = (pr: LinkedThreadPullRequest): boolean =>
    mentionsKey(pr) || namesUrl(pr) || namesNumber(pr);

  const deduped = new Map<string, LinkedThreadPullRequest>();
  for (const thread of threads) {
    const candidates =
      thread.issueCount <= 1 ? thread.pullRequests : thread.pullRequests.filter(namesPullRequest);
    for (const pr of candidates) {
      const id = pr.key;
      const existing = deduped.get(id);
      if (existing === undefined || isBetterSnapshot(pr, existing)) deduped.set(id, pr);
    }
  }

  return [...deduped.values()]
    .toSorted(
      (a, b) =>
        Date.parse(b.linkedAt) - Date.parse(a.linkedAt) ||
        b.number - a.number ||
        a.key.localeCompare(b.key),
    )
    .slice(0, MAX_LINKED_PULL_REQUESTS)
    .map((pr) => ({
      repository: pr.repository,
      number: pr.number,
      title: pr.title ?? `#${pr.number}`,
      url: pr.url,
      state: pr.state ?? "open",
      isDraft: pr.isDraft,
      closesIssue: false,
    }));
}

// @mara implements REQ-ZBAN-ACTIVITY
export function issueActivity(
  issue: {
    readonly key: string;
    readonly state: IssueState;
    readonly closedAt: string | null;
    readonly projectFolderClosed: boolean;
    /** The current copy's body text, as zban stores it. */
    readonly body: string;
  },
  threads: ReadonlyArray<LinkedThread>,
  calls: ReadonlyArray<IssueToolCall>,
  scope: string,
): {
  readonly assignees: ReadonlyArray<IssueActor>;
  readonly comments: ReadonlyArray<IssueComment>;
  readonly linkedPullRequests: ReadonlyArray<IssueLinkedPullRequest>;
} {
  const closed = issue.state.category === "closed";
  const closedAtMs = issue.closedAt === null ? Number.NaN : Date.parse(issue.closedAt);
  const running =
    closed && issue.projectFolderClosed ? [] : threads.filter(({ run }) => run === "active");
  const workers = running.filter(({ role }) => role === "implementation");
  const holders =
    workers.length > 0 ? workers : running.filter(({ role }) => ROLES.get(role) === undefined);
  const assignees = [...new Set(holders.map(({ model }) => formatModelSlugName(model)))].map(agent);

  let closingCall: IssueToolCall | null = null;
  if (closed && issue.closedAt !== null) {
    // Disregard closures before the latest recorded reopening; then take the first match
    // because zban preserves closed_at on done -> cancelled.
    const lastReopenIndex = calls.findLastIndex(
      (call) => call.changes.status !== null && !isClosingStatus(call.changes.status),
    );
    closingCall =
      calls
        .slice(lastReopenIndex + 1)
        .find(
          (call) =>
            isClosingStatus(call.changes.status) &&
            (call.outputClosedAt !== null
              ? Date.parse(call.outputClosedAt) === closedAtMs
              : Number.isFinite(closedAtMs) &&
                Math.abs(Date.parse(call.at) - closedAtMs) <= 10_000),
        ) ?? null;
  }

  const recentCalls = calls.slice(-MAX_CALL_ENTRIES);
  const boundedCalls =
    calls.length <= MAX_CALL_ENTRIES
      ? calls
      : closingCall !== null && !recentCalls.some((call) => call.id === closingCall.id)
        ? [closingCall, ...calls.slice(-(MAX_CALL_ENTRIES - 1))]
        : recentCalls;

  const threadById = new Map(threads.map((thread) => [thread.id, thread]));
  const threadsWithActivity = new Set<ThreadId>();
  const authorForCall = (call: IssueToolCall): IssueActor => {
    const rawModel = call.model ?? threadById.get(call.threadId)?.model;
    return agent(rawModel === undefined ? "zban" : formatModelSlugName(rawModel));
  };
  const entries: Entry[] = [];

  for (const call of boundedCalls) {
    const isClosing = closingCall !== null && call.id === closingCall.id;
    const body = summarizeIssueCall(call, { scope, omitClosingStatus: isClosing });
    if (body === null) continue;
    threadsWithActivity.add(call.threadId);
    const callMs = Date.parse(call.at);
    // zban stores closed_at in whole seconds; clamp small rounding drift so Closed stays last.
    const createdAt =
      isClosing &&
      issue.closedAt !== null &&
      Number.isFinite(closedAtMs) &&
      callMs > closedAtMs &&
      callMs - closedAtMs < 2_000
        ? issue.closedAt
        : call.at;
    entries.push({
      comment: {
        id: `call:${call.id}`,
        author: authorForCall(call),
        body,
        createdAt,
        url: null,
      },
      sortAt: Date.parse(createdAt),
      order: 0,
    });
  }

  if (closed && issue.closedAt !== null) {
    if (closingCall !== null) {
      threadsWithActivity.add(closingCall.threadId);
      entries.push({
        comment: {
          id: "closed",
          author: authorForCall(closingCall),
          body: `Closed in ${formatThreadLink({ environmentId: null, threadId: closingCall.threadId })}`,
          createdAt: issue.closedAt,
          url: null,
        },
        sortAt: closedAtMs,
        order: 1,
      });
    } else {
      entries.push({
        comment: {
          id: "closed",
          author: agent("zban"),
          body: "Closed",
          createdAt: issue.closedAt,
          url: null,
        },
        sortAt: closedAtMs,
        order: 1,
      });
    }
  }

  for (const thread of threads) {
    const prefix = remark(thread);
    if (prefix === "Linked from" && threadsWithActivity.has(thread.id)) continue;
    entries.push({
      comment: {
        id: thread.id,
        author: agent(formatModelSlugName(thread.model)),
        // Without a label, clients show the thread's current title.
        body: `${prefix} ${formatThreadLink({ environmentId: null, threadId: thread.id })}`,
        createdAt: thread.linkedAt,
        url: null,
      },
      sortAt: Date.parse(thread.linkedAt),
      order: 0,
    });
  }

  return {
    assignees,
    comments: entries
      .toSorted((a, b) => a.sortAt - b.sortAt || a.order - b.order)
      .map(({ comment }) => comment),
    linkedPullRequests: issueLinkedPullRequests(issue.key, threads, issue.body),
  };
}
