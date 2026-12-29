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
  type IssueSummary,
  listIssues,
  OPEN_STATUSES,
  parseIssueUrl,
  ZbanError,
} from "@convesoft/zban";
import type {
  IssueCapabilities,
  IssueLabel,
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

const STATUSES = {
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

function toSummary(issue: ZbanIssue): TrackerIssueSummary {
  return {
    key: issue.id.toUpperCase(),
    displayKey: issue.id,
    title: issue.title,
    url: issue.url,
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
  return new IssueTrackerError({
    tracker: ZBAN_KIND,
    operation,
    reason: code === "unavailable" ? "missing-tool" : code === "not_found" ? "not-found" : "failed",
    detail: cause instanceof Error ? cause.message : "zban could not be read.",
    cause,
  });
}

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
    const known = (yield* projects.list).some(({ root }) => root === scope);
    if (!known || !(yield* holdsIssues(scope)))
      return yield* failure(
        operation,
        "failed",
        `${scope} is not a T3 project with a .zban/ folder.`,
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
      const found = yield* Effect.filter(yield* projects.list, ({ root }) => holdsIssues(root), {
        concurrency: 8,
      });
      return {
        account: viewer,
        scopes: found.map(({ title, root }) => ({ key: root, name: title })),
      };
    }),

    getViewer: () => Effect.succeed(viewer),

    listIssues: Effect.fn("ZbanIssueTracker.listIssues")(function* (input) {
      if (input.involvement !== "all" || input.assignee !== undefined)
        return { items: [], nextCursor: null };
      const wanted = input.labels ?? [];
      const labelled = (issue: TrackerIssueSummary) =>
        wanted.every((name) => issue.labels.some((label) => label.name === name));

      // zban searches titles and bodies, never keys.
      const key = input.query?.trim().toLowerCase();
      if (key !== undefined && isIssueKey(key)) {
        const { issues } = yield* read("listIssues", input.scope, (at) =>
          getIssues({ ...at, keys: [key] }),
        );
        const items = issues
          .filter(({ state }) => input.state === "all" || state === input.state)
          .map(toSummary)
          .filter(labelled);
        if (items.length > 0) return { items, nextCursor: null };
      }

      const items: TrackerIssueSummary[] = [];
      let cursor = input.cursor;
      // zban cannot filter by label, so a filtered page is filled from as many of its pages as needed.
      do {
        const page = yield* read("listIssues", input.scope, (at) =>
          listIssues({
            ...at,
            status: STATUSES[input.state],
            limit: input.limit,
            ...(input.query === undefined ? {} : { search: input.query }),
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        items.push(...page.issues.map(toSummary).filter(labelled));
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined && items.length < input.limit);
      return { items, nextCursor: cursor ?? null };
    }),

    getIssueSummaries: Effect.fn("ZbanIssueTracker.getIssueSummaries")(function* (input) {
      const keys = input.keys.map((key) => key.toLowerCase()).filter(isIssueKey);
      if (keys.length === 0) return [];
      const { issues } = yield* read("getIssueSummaries", input.scope, (at) =>
        getIssues({ ...at, keys }),
      );
      return issues.map(toSummary);
    }),

    getIssue: Effect.fn("ZbanIssueTracker.getIssue")(function* (input) {
      const key = input.key.toLowerCase();
      if (!isIssueKey(key))
        return yield* failure("getIssue", "not-found", `${input.key} is not a zban key.`);
      const issue = yield* read("getIssue", input.scope, (at) => getIssue({ ...at, key }));
      return {
        ...toSummary(issue),
        body: issue.body,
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
