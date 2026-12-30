/**
 * zban as an issue tracker. A scope is the absolute path of a T3 project folder that holds
 * `.zban/`. zban names no people and keeps no comments; T3's threads stand in for them.
 *
 * Issue keys are upper case here because the server upper-cases the keys agents pass; the display
 * key is zban's own spelling.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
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
import { issueActivity } from "./issueActivity.ts";
import * as ZbanProjects from "./ZbanProjects.ts";
import * as ZbanThreads from "./ZbanThreads.ts";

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

type ZbanCall<A> = (input: {
  readonly directory: string;
  readonly bin: string;
  readonly signal: AbortSignal;
}) => Promise<A>;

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
            "Neither this project's .zban/ nor its worktrees have such an issue. It may exist only on a branch that is not checked out.",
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
  const threads = yield* ZbanThreads.ZbanThreads;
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

  const run = <A>(operation: string, directory: string, call: ZbanCall<A>) =>
    Effect.tryPromise({
      try: (signal) => call({ directory, bin: "zban", signal }),
      catch: (cause) => toTrackerError(operation, cause),
    });

  /**
   * The way in for a scope: a client names the scope, so it must be a T3 project's folder, and hold
   * `.zban/` itself because zban would search the folders above it.
   */
  const read = Effect.fn("ZbanIssueTracker.read")(function* <A>(
    operation: string,
    scope: string,
    call: ZbanCall<A>,
  ) {
    if (!(yield* folders).some(({ root }) => root === scope))
      return yield* failure(
        operation,
        "failed",
        `${scope} is not a T3 project with a .zban/ folder, or another project's path differs only by case.`,
      );
    return yield* run(operation, scope, call);
  });

  /** When the folder's file of an issue last changed, or null without one. zban names it by key. */
  const changedAt = (folder: string, key: string) =>
    Effect.forEach([[], ["archive"]], (below) =>
      fileSystem.stat(path.join(folder, ".zban", ...below, `${key}.md`)).pipe(
        Effect.map(({ mtime }) => [
          Option.match(mtime, { onNone: () => 0, onSome: (at) => at.getTime() }),
        ]),
        Effect.orElseSucceed((): number[] => []),
      ),
    ).pipe(Effect.map((times) => (times.flat().length === 0 ? null : Math.max(...times.flat()))));

  /**
   * The project's worktrees to read these issues from, each with its keys. A worktree serves the
   * issues that the project's own folder lacks and of which it has the newest file. One that the
   * folder holds but zban cannot read stays an error, not a branch's older copy.
   */
  const worktreesHolding = Effect.fn("ZbanIssueTracker.worktreesHolding")(function* (
    scope: string,
    keys: ReadonlyArray<string>,
  ) {
    const newest = new Map<string, { readonly folder: string; readonly changed: number }>();
    const missing = yield* Effect.filter(keys, (key) =>
      changedAt(scope, key).pipe(Effect.map((changed) => changed === null)),
    );
    if (missing.length === 0) return new Map<string, string[]>();
    const changes = (folder: string) =>
      Effect.forEach(missing, (key) =>
        changedAt(folder, key).pipe(Effect.map((changed) => ({ key, folder, changed }))),
      );
    const folders = yield* projects.worktrees(scope, (folder) =>
      Effect.zipWith(
        holdsIssues(folder),
        changes(folder),
        (holds, found) => holds && found.some(({ changed }) => changed !== null),
      ),
    );
    for (const { key, folder, changed } of (yield* Effect.forEach(folders, changes)).flat()) {
      if (changed !== null && changed > (newest.get(key)?.changed ?? -1))
        newest.set(key, { folder, changed });
    }
    return Map.groupBy(newest.keys(), (key) => newest.get(key)!.folder);
  });

  const summariesOf = Effect.fn("ZbanIssueTracker.summariesOf")(function* (
    operation: string,
    scope: string,
    named: ReadonlyArray<string>,
  ) {
    const keys = [...new Set(named)];
    const lookUp =
      (wanted: ReadonlyArray<string>): ZbanCall<ReadonlyArray<IssueSummary>> =>
      (at) =>
        getIssues({ ...at, keys: wanted }).then(({ issues }) => issues);
    const own = yield* read(operation, scope, lookUp(keys));
    const missing = keys.filter((key) => !own.some(({ id }) => id === key));
    const elsewhere = yield* Effect.forEach(
      yield* worktreesHolding(scope, missing),
      ([folder, held]) => run(operation, folder, lookUp(held)),
      { concurrency: 4 },
    );
    return [...own, ...elsewhere.flat()].map((issue) => toSummary(scope, issue));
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
      const matching = yield* read("listIssues", input.scope, (at) =>
        listIssues({ ...at, status, search: search || undefined }),
      );
      // zban searches titles and bodies, never keys.
      const named =
        key !== undefined && isIssueKey(key)
          ? yield* summariesOf("listIssues", input.scope, [key])
          : [];
      const found = new Map(
        [
          ...matching.issues.map((issue) => toSummary(input.scope, issue)),
          ...named.filter(({ state }) => input.state === "all" || state.category === input.state),
        ].map((issue) => [issue.key, issue]),
      );
      // Each call reads the whole folder anyway, so pages are cut here, after the label filter.
      const { cursor } = input;
      const rest = [...found.values()]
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
      return keys.length === 0 ? [] : yield* summariesOf("getIssueSummaries", input.scope, keys);
    }),

    getIssue: Effect.fn("ZbanIssueTracker.getIssue")(function* (input) {
      const key = input.key.toLowerCase();
      if (!isIssueKey(key))
        return yield* failure("getIssue", "not-found", `${input.key} is not a zban key.`);
      const show: ZbanCall<IssueDetail> = (at) => getIssue({ ...at, key });
      const issue = yield* read("getIssue", input.scope, show).pipe(
        Effect.catchIf(
          ({ reason }) => reason === "not-found",
          (missing) =>
            worktreesHolding(input.scope, [key]).pipe(
              Effect.flatMap((held) => {
                const [folder] = held.keys();
                return folder === undefined ? Effect.fail(missing) : run("getIssue", folder, show);
              }),
            ),
        ),
      );
      const summary = toSummary(input.scope, issue);
      return {
        ...summary,
        ...issueActivity(summary, yield* threads.linkedTo({ scope: input.scope, key })),
        body: issue.body,
        viewer: null,
        viewerPermissions: READ_ONLY,
        states: [],
        commentsCursor: null,
        events: [],
        linkedPullRequests: [],
      };
    }),

    getComments: () => Effect.succeed({ comments: [], nextCursor: null }),
  };
  return api;
});
