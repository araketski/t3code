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
import { chooseCurrentCopy, gitBlobHash, type IssueCopyCandidate } from "./copyChoice.ts";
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

type IssueFileInspection =
  | { readonly kind: "ambiguous" }
  | { readonly kind: "missing" }
  | { readonly kind: "file"; readonly blobHash: string; readonly mtimeMs: number };

type ChosenFolder = {
  readonly folder: string;
  readonly inProjectFolder: boolean;
};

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

  const fileExists = (file: string) =>
    fileSystem.exists(file).pipe(Effect.orElseSucceed(() => false));

  const holdsIssues = (root: string) => fileExists(path.join(root, ".zban", "config.toml"));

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
  const requireScope = Effect.fn("ZbanIssueTracker.requireScope")(function* (
    operation: string,
    scope: string,
  ) {
    if (!(yield* folders).some(({ root }) => root === scope))
      return yield* failure(
        operation,
        "failed",
        `${scope} is not a T3 project with a .zban/ folder, or another project's path differs only by case.`,
      );
  });

  const inspectIssueFile = Effect.fn("ZbanIssueTracker.inspectIssueFile")(function* (
    folder: string,
    key: string,
  ) {
    const active = path.join(folder, ".zban", `${key}.md`);
    const archived = path.join(folder, ".zban", "archive", `${key}.md`);
    const hasActive = yield* fileExists(active);
    const hasArchived = yield* fileExists(archived);
    if (hasActive && hasArchived) return { kind: "ambiguous" } as const;
    if (!hasActive && !hasArchived) return { kind: "missing" } as const;
    return yield* Effect.gen(function* () {
      const [bytes, stat] = yield* Effect.all([
        fileSystem.readFile(hasActive ? active : archived),
        fileSystem.stat(hasActive ? active : archived),
      ]);
      return {
        kind: "file" as const,
        blobHash: gitBlobHash(bytes),
        mtimeMs: Option.match(stat.mtime, { onNone: () => 0, onSome: (at) => at.getTime() }),
      };
    }).pipe(Effect.orElseSucceed((): IssueFileInspection => ({ kind: "missing" })));
  });

  const chooseFolders = Effect.fn("ZbanIssueTracker.chooseFolders")(function* (
    scope: string,
    keys: ReadonlyArray<string>,
    linkedWorktreesByKey: ReadonlyMap<string, ReadonlyArray<string>>,
  ) {
    const wantedKeys = [...new Set(keys.map((key) => key.toLowerCase()))];
    const chosen = new Map<string, ChosenFolder>();
    const candidatesByKey = new Map<string, IssueCopyCandidate[]>();
    const presentKeys: string[] = [];
    const missingKeys: string[] = [];

    const scopeFiles = yield* Effect.forEach(
      wantedKeys,
      (key) => inspectIssueFile(scope, key).pipe(Effect.map((inspection) => ({ key, inspection }))),
      { concurrency: 8 },
    );
    for (const { key, inspection } of scopeFiles) {
      if (inspection.kind === "ambiguous") {
        chosen.set(key, { folder: scope, inProjectFolder: true });
      } else if (inspection.kind === "file") {
        presentKeys.push(key);
        candidatesByKey.set(key, [
          {
            folder: scope,
            isProjectFolder: true,
            blobHash: inspection.blobHash,
            mtimeMs: inspection.mtimeMs,
          },
        ]);
      } else {
        missingKeys.push(key);
      }
    }

    const addCandidate = (key: string, candidate: IssueCopyCandidate) => {
      const candidates = candidatesByKey.get(key);
      if (candidates === undefined) {
        candidatesByKey.set(key, [candidate]);
        return;
      }
      if (!candidates.some(({ folder }) => folder === candidate.folder)) candidates.push(candidate);
    };

    if (presentKeys.length > 0) {
      const scopeReal = yield* fileSystem.realPath(scope).pipe(Effect.orElseSucceed(() => scope));
      const linkedByKey = new Map<string, Set<string>>();
      const wantedLinked = new Set<string>();
      for (const key of presentKeys) {
        const resolved = new Set<string>();
        for (const raw of linkedWorktreesByKey.get(key) ?? []) {
          const real = yield* fileSystem.realPath(raw).pipe(Effect.orElseSucceed(() => null));
          if (real === null || real === scope || real === scopeReal) continue;
          resolved.add(real);
          wantedLinked.add(real);
        }
        if (resolved.size > 0) linkedByKey.set(key, resolved);
      }
      if (wantedLinked.size > 0) {
        const verified = yield* projects.worktrees(scope, (folder) =>
          Effect.gen(function* () {
            const real = yield* fileSystem.realPath(folder).pipe(Effect.orElseSucceed(() => null));
            if (!wantedLinked.has(folder) && (real === null || !wantedLinked.has(real))) {
              return false;
            }
            return yield* holdsIssues(folder);
          }),
        );
        const verifiedReals = new Map<string, string>();
        for (const folder of new Set(verified)) {
          const real = yield* fileSystem.realPath(folder).pipe(Effect.orElseSucceed(() => folder));
          verifiedReals.set(folder, real);
        }
        for (const key of presentKeys) {
          const paths = linkedByKey.get(key);
          if (paths === undefined) continue;
          for (const [folder, real] of verifiedReals) {
            if (!paths.has(folder) && !paths.has(real)) continue;
            const inspection = yield* inspectIssueFile(folder, key);
            if (inspection.kind !== "file") continue;
            addCandidate(key, {
              folder,
              isProjectFolder: false,
              blobHash: inspection.blobHash,
              mtimeMs: inspection.mtimeMs,
            });
          }
        }
      }
    }

    if (missingKeys.length > 0) {
      const verified = yield* projects.worktrees(scope, (folder) =>
        Effect.gen(function* () {
          if (!(yield* holdsIssues(folder))) return false;
          for (const key of missingKeys) {
            const active = yield* fileExists(path.join(folder, ".zban", `${key}.md`));
            if (active) return true;
            const archived = yield* fileExists(path.join(folder, ".zban", "archive", `${key}.md`));
            if (archived) return true;
          }
          return false;
        }),
      );
      for (const folder of new Set(verified)) {
        for (const key of missingKeys) {
          const inspection = yield* inspectIssueFile(folder, key);
          if (inspection.kind !== "file") continue;
          addCandidate(key, {
            folder,
            isProjectFolder: false,
            blobHash: inspection.blobHash,
            mtimeMs: inspection.mtimeMs,
          });
        }
      }
    }

    const differing = wantedKeys.filter((key) => {
      if (chosen.has(key)) return false;
      const candidates = candidatesByKey.get(key);
      if (candidates === undefined) return false;
      return new Set(candidates.map(({ blobHash }) => blobHash)).size > 1;
    });
    let histories: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>> = new Map();
    if (differing.length > 0) {
      const requestsByFolder = new Map<string, Set<string>>();
      for (const key of differing) {
        for (const { folder } of candidatesByKey.get(key) ?? []) {
          let folderKeys = requestsByFolder.get(folder);
          if (folderKeys === undefined) {
            folderKeys = new Set();
            requestsByFolder.set(folder, folderKeys);
          }
          folderKeys.add(key);
        }
      }
      histories = yield* projects.issueHistoryBlobs({
        root: scope,
        requests: [...requestsByFolder].map(([folder, folderKeys]) => ({
          folder,
          keys: [...folderKeys],
        })),
      });
    }

    const emptyHistory: ReadonlySet<string> = new Set();
    for (const key of wantedKeys) {
      if (chosen.has(key)) continue;
      const candidates = candidatesByKey.get(key);
      if (candidates === undefined || candidates.length === 0) continue;
      const historyForKey = new Map<string, ReadonlySet<string>>();
      for (const candidate of candidates) {
        if (!histories.has(candidate.folder)) continue;
        const folderHistory = histories.get(candidate.folder);
        if (folderHistory === undefined) continue;
        historyForKey.set(candidate.folder, folderHistory.get(key) ?? emptyHistory);
      }
      const winner = chooseCurrentCopy(candidates, historyForKey);
      if (winner !== null) {
        chosen.set(key, {
          folder: winner.folder,
          inProjectFolder: candidates.some((candidate) => candidate.isProjectFolder),
        });
      }
    }
    return chosen;
  });

  const summariesOf = Effect.fn("ZbanIssueTracker.summariesOf")(function* (
    operation: string,
    scope: string,
    named: ReadonlyArray<string>,
  ) {
    yield* requireScope(operation, scope);
    const keys = [...new Set(named.map((key) => key.toLowerCase()).filter(isIssueKey))];
    if (keys.length === 0) return [];
    const linked = yield* threads.linkedWorktrees({ scope, keys });
    const chosen = yield* chooseFolders(scope, keys, linked);
    const groups = new Map<string, string[]>();
    for (const [key, choice] of chosen) {
      const held = groups.get(choice.folder);
      if (held === undefined) groups.set(choice.folder, [key]);
      else held.push(key);
    }
    const lookUp =
      (wanted: ReadonlyArray<string>): ZbanCall<ReadonlyArray<IssueSummary>> =>
      (at) =>
        getIssues({ ...at, keys: wanted }).then(({ issues }) => issues);
    const found = yield* Effect.forEach(
      groups,
      ([folder, held]) => run(operation, folder, lookUp(held)),
      { concurrency: 4 },
    );
    return found.flat().map((issue) => toSummary(scope, issue));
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
      yield* requireScope("listIssues", input.scope);
      const wanted = input.labels ?? [];
      const labelled = (issue: TrackerIssueSummary) =>
        wanted.every((name) => issue.labels.some((label) => label.name === name));

      const status = STATUSES[input.state];
      const search = input.query?.trim();
      const key = search?.toLowerCase();
      const matching = yield* run("listIssues", input.scope, (at) =>
        listIssues({ ...at, status, search: search || undefined }),
      );
      const linkedMap = yield* threads.linkedWorktrees({ scope: input.scope });
      const linkedKeys = [...linkedMap.keys()].filter(isIssueKey);
      const chosenLinked: ReadonlyMap<string, ChosenFolder> =
        linkedKeys.length === 0
          ? new Map()
          : yield* chooseFolders(input.scope, linkedKeys, linkedMap);
      const overridesByFolder = new Map<string, string[]>();
      for (const [linkedKey, choice] of chosenLinked) {
        if (choice.folder === input.scope) continue;
        const held = overridesByFolder.get(choice.folder);
        if (held === undefined) overridesByFolder.set(choice.folder, [linkedKey]);
        else held.push(linkedKey);
      }
      const overlays = yield* Effect.forEach(
        overridesByFolder,
        ([folder, held]) =>
          Effect.gen(function* () {
            const heldSet = new Set(held);
            const readOverlay: ZbanCall<ReadonlyArray<IssueSummary>> = search
              ? (at) => listIssues({ ...at, status, search }).then(({ issues }) => issues)
              : (at) => getIssues({ ...at, keys: held }).then(({ issues }) => issues);
            const issues = yield* run("listIssues", folder, readOverlay).pipe(
              Effect.orElseSucceed((): ReadonlyArray<IssueSummary> | null => null),
            );
            if (issues === null) return null;
            const kept = search
              ? issues.filter((issue) => heldSet.has(issue.id.toLowerCase()))
              : issues.filter((issue) => input.state === "all" || issue.state === input.state);
            return { held, summaries: kept.map((issue) => toSummary(input.scope, issue)) };
          }),
        { concurrency: 4 },
      );
      const succeededOverrides = new Set<string>();
      for (const overlay of overlays) {
        if (overlay === null) continue;
        for (const heldKey of overlay.held) succeededOverrides.add(heldKey);
      }
      const found = new Map<string, TrackerIssueSummary>();
      for (const issue of matching.issues) {
        if (succeededOverrides.has(issue.id.toLowerCase())) continue;
        const summary = toSummary(input.scope, issue);
        found.set(summary.key, summary);
      }
      for (const overlay of overlays) {
        if (overlay === null) continue;
        for (const issue of overlay.summaries) found.set(issue.key, issue);
      }
      // zban searches titles and bodies, never keys.
      if (key !== undefined && isIssueKey(key)) {
        const named = yield* summariesOf("listIssues", input.scope, [key]);
        for (const summary of named) {
          if (input.state === "all" || summary.state.category === input.state) {
            found.set(summary.key, summary);
          }
        }
      }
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
      return yield* summariesOf("getIssueSummaries", input.scope, input.keys);
    }),

    getIssue: Effect.fn("ZbanIssueTracker.getIssue")(function* (input) {
      const key = input.key.toLowerCase();
      if (!isIssueKey(key))
        return yield* failure("getIssue", "not-found", `${input.key} is not a zban key.`);
      yield* requireScope("getIssue", input.scope);
      const linked = yield* threads.linkedTo({ scope: input.scope, key });
      const linkedPaths = [
        ...new Set(
          linked.flatMap(({ worktreePath }) => (worktreePath === null ? [] : [worktreePath])),
        ),
      ];
      const chosen = yield* chooseFolders(
        input.scope,
        [key],
        new Map<string, ReadonlyArray<string>>([[key, linkedPaths]]),
      );
      const choice = chosen.get(key);
      if (choice === undefined) {
        return yield* failure(
          "getIssue",
          "not-found",
          "Neither this project's .zban/ nor its worktrees have such an issue. It may exist only on a branch that is not checked out.",
        );
      }
      const issue = yield* run("getIssue", choice.folder, (at) => getIssue({ ...at, key }));
      const summary = toSummary(input.scope, issue);
      let projectFolderClosed: boolean;
      if (choice.folder === input.scope) {
        projectFolderClosed = summary.state.category === "closed";
      } else if (!choice.inProjectFolder || summary.state.category === "open") {
        projectFolderClosed = false;
      } else {
        projectFolderClosed = yield* run("getIssue", input.scope, (at) =>
          getIssues({ ...at, keys: [key] }),
        ).pipe(
          Effect.map(({ issues }) => issues[0]?.state === "closed"),
          Effect.orElseSucceed(() => false),
        );
      }
      return {
        ...summary,
        ...issueActivity({ ...summary, projectFolderClosed }, linked),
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
