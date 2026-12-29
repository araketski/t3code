/**
 * zban as an issue tracker. A scope is the absolute path of a T3 project folder that holds
 * `.zban/`. zban names no people and keeps no comments, so those parts of an issue stay empty.
 *
 * Issue keys are upper case here because the server upper-cases the keys agents pass; the display
 * key is zban's own spelling.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import {
  CLOSED_STATUSES,
  getIssue,
  getIssues,
  isIssueKey,
  type IssueDetail,
  type IssueStatus,
  type IssueSummary,
  issueUrl,
  listIssues,
  OPEN_STATUSES,
  parseIssueUrl,
  ZbanError,
} from "@convesoft/zban";
import type {
  IssueCapabilities,
  IssueLabel,
  IssueListState,
  IssueState,
  StandaloneIssueTrackerDescriptor,
} from "@t3tools/contracts/issue";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  IssueTrackerError,
  type StandaloneIssueTrackerApi,
  type TrackerIssueSummary,
} from "@t3tools/source-control-core/server/IssueTracker";

import { ZBAN_KIND } from "../shared/zban.ts";
import * as ZbanProjects from "./ZbanProjects.ts";

const HOST = "zban";

const DESCRIPTOR: StandaloneIssueTrackerDescriptor = {
  tracker: ZBAN_KIND,
  displayName: "zban",
  host: HOST,
  scopeNoun: "folder",
  local: true,
  // Required on the wire, and drawn only by clients that predate `local`.
  credential: { label: "Nothing to enter", helpUrl: null },
};

const CAPABILITIES: IssueCapabilities = {
  create: false,
  edit: false,
  comment: false,
  labels: false,
  assignees: false,
  reactions: false,
  templates: false,
  linkedPullRequests: false,
  events: false,
  search: true,
};

const READ_ONLY = {
  setState: false,
  comment: false,
  edit: false,
  labels: false,
  assignees: false,
};

const STATUSES: Record<IssueListState, ReadonlyArray<IssueStatus>> = {
  open: OPEN_STATUSES,
  closed: CLOSED_STATUSES,
  all: [...OPEN_STATUSES, ...CLOSED_STATUSES],
};

type ZbanIssue = IssueSummary | IssueDetail;

function toState({ state, status }: ZbanIssue): IssueState {
  return state === "open"
    ? { category: "open", name: status }
    : {
        category: "closed",
        name: status,
        closeReason: status === "done" ? "completed" : status,
      };
}

/** The type, any priority but the default, and the tags, which are all zban sorts issues by. */
function toLabels({ type, priority, tags }: ZbanIssue): ReadonlyArray<IssueLabel> {
  const names = new Set([type, ...(priority === "normal" ? [] : [priority]), ...tags]);
  return [...names].map((name) => ({ name, color: null }));
}

/** The link names the project's own folder; zban's names the one a symlink leads to. */
function toSummary(directory: string, issue: ZbanIssue): TrackerIssueSummary {
  return {
    key: issue.id.toUpperCase(),
    displayKey: issue.id,
    title: issue.title,
    url: issueUrl({ directory, key: issue.id }),
    author: null,
    state: toState(issue),
    createdAt: issue.created_at,
    // zban records no update time, and pages arrive by creation time.
    updatedAt: issue.created_at,
    closedAt: issue.closed_at,
    assignees: [],
    labels: toLabels(issue),
    commentCount: 0,
  };
}

const failure = (operation: string, reason: IssueTrackerError["reason"], detail: string) =>
  new IssueTrackerError({ tracker: ZBAN_KIND, operation, reason, detail });

function toTrackerError(operation: string, cause: unknown): IssueTrackerError {
  const code = cause instanceof ZbanError ? cause.code : null;
  const [reason, detail] =
    code === "unavailable"
      ? ([
          "missing-tool",
          "The zban program could not be run. Install it on the server's PATH.",
        ] as const)
      : code === "not_found"
        ? ([
            "not-found",
            "This project's .zban/ has no such issue. It may exist only on another branch or worktree.",
          ] as const)
        : (["failed", `zban could not read this project (${code ?? "unknown error"}).`] as const);
  return new IssueTrackerError({ tracker: ZBAN_KIND, operation, reason, detail, cause });
}

/** Newest first. The key orders issues of the same second, so a page can end between them. */
const positionOf = (issue: TrackerIssueSummary) => `${issue.createdAt} ${issue.displayKey}`;

// @mara implements REQ-ZBAN-ISSUES
// @mara implements ADR-5
export const make = Effect.gen(function* () {
  const projects = yield* ZbanProjects.ZbanProjects;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const viewer = (yield* HostProcess.Username) ?? HOST;

  const holdsIssues = (root: string) =>
    fileSystem
      .exists(path.join(root, ".zban", "config.toml"))
      .pipe(Effect.orElseSucceed(() => false));

  /**
   * T3 ignores the case of a scope, so two folders that differ only by case would show each
   * other's issues. Neither is offered.
   */
  const folders = projects.list.pipe(
    Effect.flatMap((listed) =>
      Effect.filter(
        listed.filter(
          ({ root }) =>
            !listed.some(
              (other) => other.root !== root && other.root.toLowerCase() === root.toLowerCase(),
            ),
        ),
        ({ root }) => holdsIssues(root),
        { concurrency: 8 },
      ),
    ),
  );

  /**
   * The one way to zban: a client names the scope, so it must be a T3 project's folder, and hold
   * `.zban/` itself because zban would search the folders above it.
   */
  const read = Effect.fn("ZbanIssueTracker.read")(function* <A>(
    operation: string,
    scope: string,
    call: (input: {
      readonly directory: string;
      readonly bin: string;
      readonly signal: AbortSignal;
    }) => Promise<A>,
  ) {
    if (!(yield* folders).some(({ root }) => root === scope))
      return yield* failure(
        operation,
        "failed",
        `${scope} is not a T3 project with a .zban/ folder, or another project's path differs only by case.`,
      );
    return yield* Effect.tryPromise({
      try: (signal) => call({ directory: scope, bin: "zban", signal }),
      catch: (cause) => toTrackerError(operation, cause),
    });
  });

  const api: StandaloneIssueTrackerApi = {
    kind: ZBAN_KIND,
    capabilities: CAPABILITIES,
    standalone: DESCRIPTOR,

    parseIssueUrl: (url) => {
      const link = parseIssueUrl(url.href);
      return link === null
        ? null
        : { host: HOST, workspace: HOST, scope: link.directory, key: link.key.toUpperCase() };
    },

    probeCredential: Effect.fn("ZbanIssueTracker.probeCredential")(function* () {
      return {
        account: viewer,
        scopes: (yield* folders).map(({ title, root }) => ({ key: root, name: title })),
      };
    }),

    getViewer: () => Effect.succeed(viewer),

    listIssues: Effect.fn("ZbanIssueTracker.listIssues")(function* (input) {
      if (input.involvement !== "all" || input.assignee !== undefined)
        return { items: [], nextCursor: null };
      const wanted = input.labels ?? [];
      const labelled = (issue: TrackerIssueSummary) =>
        wanted.every((name) => issue.labels.some((label) => label.name === name));

      const status = STATUSES[input.state];
      const search = input.query?.trim();
      const key = search?.toLowerCase();
      const found = yield* read("listIssues", input.scope, async (at) => {
        const { issues } = await listIssues({ ...at, status, search: search || undefined });
        if (key === undefined || !isIssueKey(key))
          return issues.map((issue) => toSummary(at.directory, issue));
        // zban searches titles and bodies, never keys.
        const named = await getIssues({ ...at, keys: [key] });
        const byId = new Map(
          [...issues, ...named.issues.filter((issue) => status.includes(issue.status))].map(
            (issue) => [issue.id, issue],
          ),
        );
        return [...byId.values()].map((issue) => toSummary(at.directory, issue));
      });
      // Each call reads the whole folder anyway, so pages are cut here, after the label filter.
      const { cursor } = input;
      const rest = found
        .filter((issue) => labelled(issue) && (cursor === undefined || positionOf(issue) < cursor))
        .sort((a, b) => (positionOf(a) < positionOf(b) ? 1 : -1));
      const items = rest.slice(0, input.limit);
      const last = items.at(-1);
      return {
        items,
        nextCursor: rest.length > items.length && last !== undefined ? positionOf(last) : null,
      };
    }),

    getIssueSummaries: Effect.fn("ZbanIssueTracker.getIssueSummaries")(function* (input) {
      const keys = input.keys.map((key) => key.toLowerCase()).filter(isIssueKey);
      if (keys.length === 0) return [];
      return yield* read("getIssueSummaries", input.scope, async (at) => {
        const { issues } = await getIssues({ ...at, keys });
        return issues.map((issue) => toSummary(at.directory, issue));
      });
    }),

    getIssue: Effect.fn("ZbanIssueTracker.getIssue")(function* (input) {
      const key = input.key.toLowerCase();
      if (!isIssueKey(key))
        return yield* failure("getIssue", "not-found", `${input.key} is not a zban key.`);
      const issue = yield* read("getIssue", input.scope, async (at) => {
        const shown = await getIssue({ ...at, key });
        return { ...toSummary(at.directory, shown), body: shown.body };
      });
      return {
        ...issue,
        viewer: null,
        viewerPermissions: READ_ONLY,
        states: [],
        comments: [],
        commentsCursor: null,
        events: [],
        linkedPullRequests: [],
      };
    }),

    getComments: () => Effect.succeed({ comments: [], nextCursor: null }),
  };
  return api;
});
