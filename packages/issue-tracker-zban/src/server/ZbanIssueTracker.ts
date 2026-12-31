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
  IssueListSort,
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
import {
  chooseCurrentCopy,
  detectHashAlgorithm,
  gitBlobHash,
  type IssueCopyCandidate,
  toIsoUtc,
  warningIssueKeys,
} from "./copyChoice.ts";
import { issueActivity } from "./issueActivity.ts";
import { collectIssueRelations, formatIssueBody, referencedIssueKeys } from "./issueBody.ts";
import { statusName } from "./statusName.ts";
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
  labels: true,
  assignees: false,
  reactions: false,
  templates: false,
  linkedPullRequests: true,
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
  | { readonly kind: "unreadable" }
  | { readonly kind: "missing" }
  | {
      readonly kind: "file";
      readonly bytes: Uint8Array;
      readonly sha1: string;
      readonly mtimeMs: number;
    };

interface InspectedCandidate extends IssueCopyCandidate {
  readonly bytes: Uint8Array;
}

interface ChosenFolder {
  readonly folder: string;
  readonly inProjectFolder: boolean;
}

interface ResolvedIssueSummary {
  readonly issue: IssueSummary;
  readonly folder: string;
}

type ZbanCall<A> = (input: {
  readonly directory: string;
  readonly bin: string;
  readonly signal: AbortSignal;
}) => Promise<A>;

function toState({ state, status }: ZbanIssue): IssueState {
  const name = statusName(status);
  return state === "open"
    ? { category: "open", name }
    : {
        category: "closed",
        name,
        closeReason: status === "done" ? "completed" : status,
      };
}

/** The type, any priority but the default, and the tags, which are all zban sorts issues by. */
function toLabels({ type, priority, tags }: ZbanIssue): ReadonlyArray<IssueLabel> {
  const names = new Set([type, ...(priority === "normal" ? [] : [priority]), ...tags]);
  return [...names].map((name) => ({ name, color: null }));
}

/** The link names the project's own folder; zban's names the one a symlink leads to. */
function toSummary(directory: string, issue: ZbanIssue, updatedAt?: string): TrackerIssueSummary {
  return {
    key: issue.id.toUpperCase(),
    displayKey: issue.id,
    title: issue.title,
    url: issueUrl({ directory, key: issue.id }),
    author: null,
    state: toState(issue),
    createdAt: issue.created_at,
    updatedAt: toIsoUtc(updatedAt ?? issue.created_at),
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

/** Newest first. The key orders issues of the same time, so a page can end between them. */
const positionOf = (issue: TrackerIssueSummary, sort: IssueListSort) =>
  `${toIsoUtc(sort === "created" ? issue.createdAt : issue.updatedAt)} ${issue.displayKey}`;

const EMPTY_HISTORY: ReadonlySet<string> = new Set();

const EMPTY_REVERSE_LINKS = {
  children: [],
  blocks: [],
  related_from: [],
  discovered: [],
} as const;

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

  const statIssueFile = (file: string) =>
    fileSystem.stat(file).pipe(
      Effect.map(
        (stat) =>
          ({
            kind: "found",
            mtimeMs: Option.match(stat.mtime, { onNone: () => 0, onSome: (at) => at.getTime() }),
          }) as const,
      ),
      Effect.catch((error) =>
        Effect.succeed(
          error.reason._tag === "NotFound"
            ? ({ kind: "missing" } as const)
            : ({ kind: "unreadable" } as const),
        ),
      ),
    );

  const inspectIssueFile = Effect.fn("ZbanIssueTracker.inspectIssueFile")(function* (
    folder: string,
    key: string,
  ): Effect.fn.Return<IssueFileInspection> {
    const active = path.join(folder, ".zban", `${key}.md`);
    const archived = path.join(folder, ".zban", "archive", `${key}.md`);
    const [activeStat, archivedStat] = yield* Effect.all([
      statIssueFile(active),
      statIssueFile(archived),
    ]);
    if (activeStat.kind === "unreadable" || archivedStat.kind === "unreadable") {
      return { kind: "unreadable" };
    }
    if (activeStat.kind === "missing" && archivedStat.kind === "missing") {
      return { kind: "missing" };
    }
    if (activeStat.kind === "found" && archivedStat.kind === "found") {
      return { kind: "unreadable" };
    }
    const [target, mtimeMs] =
      activeStat.kind === "found"
        ? ([active, activeStat.mtimeMs] as const)
        : archivedStat.kind === "found"
          ? ([archived, archivedStat.mtimeMs] as const)
          : ([archived, 0] as const);
    return yield* fileSystem.readFile(target).pipe(
      Effect.map((bytes): IssueFileInspection => ({
        kind: "file",
        bytes,
        sha1: gitBlobHash(bytes),
        mtimeMs,
      })),
      // File exists on disk; keep it from being mistaken for missing and shadowed by a worktree.
      Effect.orElseSucceed((): IssueFileInspection => ({ kind: "unreadable" })),
    );
  });

  const resolveEligibleWorktrees = Effect.fn("ZbanIssueTracker.resolveEligibleWorktrees")(
    function* (
      scope: string,
      presentKeys: ReadonlyArray<string>,
      missingKeys: ReadonlyArray<string>,
      linkedWorktreesByKey: ReadonlyMap<string, ReadonlyArray<string>>,
    ) {
      const eligible = new Map<string, Set<string>>();
      const addEligible = (key: string, folder: string) => {
        let set = eligible.get(key);
        if (set === undefined) {
          set = new Set();
          eligible.set(key, set);
        }
        set.add(folder);
      };

      const realCache = new Map<string, string | null>();
      const realPathOf = (target: string) =>
        realCache.has(target)
          ? Effect.succeed(realCache.get(target)!)
          : fileSystem.realPath(target).pipe(
              Effect.orElseSucceed(() => null),
              Effect.tap((resolved) => Effect.sync(() => realCache.set(target, resolved))),
            );

      if (presentKeys.length > 0) {
        const scopeReal = (yield* realPathOf(scope)) ?? scope;
        const linkedByKey = new Map<string, Set<string>>();
        const wantedLinked = new Set<string>();
        const uniqueRaw = [
          ...new Set(presentKeys.flatMap((key) => linkedWorktreesByKey.get(key) ?? [])),
        ];
        yield* Effect.forEach(uniqueRaw, realPathOf, { concurrency: 16 });
        for (const key of presentKeys) {
          const resolved = new Set<string>();
          for (const raw of linkedWorktreesByKey.get(key) ?? []) {
            const real = realCache.get(raw) ?? null;
            if (real === null || real === scope || real === scopeReal) continue;
            resolved.add(real);
            wantedLinked.add(real);
          }
          if (resolved.size > 0) linkedByKey.set(key, resolved);
        }
        if (wantedLinked.size > 0) {
          const rootByFolder = new Map<string, string>();
          const verified = yield* projects.worktrees(scope, (folder, worktreeRoot) =>
            Effect.gen(function* () {
              const [realFolder, realRoot] = yield* Effect.all([
                realPathOf(folder),
                realPathOf(worktreeRoot),
              ]);
              const matches =
                (realFolder !== null && wantedLinked.has(realFolder)) ||
                (realRoot !== null && wantedLinked.has(realRoot));
              if (!matches) return false;
              rootByFolder.set(folder, worktreeRoot);
              return yield* holdsIssues(folder);
            }),
          );
          yield* Effect.forEach(verified, realPathOf, { concurrency: 16 });
          for (const folder of new Set(verified)) {
            const worktreeRoot = rootByFolder.get(folder) ?? folder;
            const realFolder = realCache.get(folder) ?? folder;
            const realRoot = realCache.get(worktreeRoot) ?? worktreeRoot;
            for (const [key, paths] of linkedByKey) {
              if (paths.has(realFolder) || paths.has(realRoot)) {
                addEligible(key, folder);
              }
            }
          }
        }
      }

      if (missingKeys.length > 0) {
        const verified = yield* projects.worktrees(scope, (folder) =>
          Effect.gen(function* () {
            if (!(yield* holdsIssues(folder))) return false;
            for (const key of missingKeys) {
              if (
                (yield* fileExists(path.join(folder, ".zban", `${key}.md`))) ||
                (yield* fileExists(path.join(folder, ".zban", "archive", `${key}.md`)))
              ) {
                return true;
              }
            }
            return false;
          }),
        );
        for (const folder of new Set(verified)) {
          for (const key of missingKeys) addEligible(key, folder);
        }
      }

      return eligible;
    },
  );

  const chooseFolders = Effect.fn("ZbanIssueTracker.chooseFolders")(function* (
    scope: string,
    keys: ReadonlyArray<string>,
    linkedWorktreesByKey: ReadonlyMap<string, ReadonlyArray<string>>,
  ) {
    const wantedKeys = [...new Set(keys.map((key) => key.toLowerCase()))];
    const chosen = new Map<string, ChosenFolder>();
    const candidatesByKey = new Map<string, InspectedCandidate[]>();
    const presentKeys: string[] = [];
    const missingKeys: string[] = [];

    const scopeFiles = yield* Effect.forEach(
      wantedKeys,
      (key) => inspectIssueFile(scope, key).pipe(Effect.map((inspection) => ({ key, inspection }))),
      { concurrency: 8 },
    );
    for (const { key, inspection } of scopeFiles) {
      if (inspection.kind === "unreadable") {
        chosen.set(key, { folder: scope, inProjectFolder: true });
      } else if (inspection.kind === "file") {
        presentKeys.push(key);
        candidatesByKey.set(key, [
          {
            folder: scope,
            isProjectFolder: true,
            blobHash: inspection.sha1,
            mtimeMs: inspection.mtimeMs,
            bytes: inspection.bytes,
          },
        ]);
      } else {
        missingKeys.push(key);
      }
    }

    const eligible = yield* resolveEligibleWorktrees(
      scope,
      presentKeys,
      missingKeys,
      linkedWorktreesByKey,
    );
    const worktreePairs = [...eligible].flatMap(([key, worktreeFolders]) =>
      [...worktreeFolders].map((folder) => ({ key, folder })),
    );
    const inspected = yield* Effect.forEach(
      worktreePairs,
      ({ key, folder }) =>
        inspectIssueFile(folder, key).pipe(
          Effect.map((inspection) => ({ key, folder, inspection })),
        ),
      { concurrency: 8 },
    );
    for (const { key, folder, inspection } of inspected) {
      if (inspection.kind !== "file") continue;
      const list = candidatesByKey.get(key) ?? [];
      if (!list.some((existing) => existing.folder === folder)) {
        list.push({
          folder,
          isProjectFolder: false,
          blobHash: inspection.sha1,
          mtimeMs: inspection.mtimeMs,
          bytes: inspection.bytes,
        });
        candidatesByKey.set(key, list);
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

    const hashAlgorithm = detectHashAlgorithm(histories);
    for (const key of wantedKeys) {
      if (chosen.has(key)) continue;
      const rawCandidates = candidatesByKey.get(key);
      if (rawCandidates === undefined || rawCandidates.length === 0) continue;
      const candidates =
        hashAlgorithm === "sha256"
          ? rawCandidates.map((candidate) => ({
              ...candidate,
              blobHash: gitBlobHash(candidate.bytes, "sha256"),
            }))
          : rawCandidates;
      const historyForKey = new Map<string, ReadonlySet<string>>();
      for (const candidate of candidates) {
        const folderHistory = histories.get(candidate.folder);
        if (folderHistory !== undefined) {
          historyForKey.set(candidate.folder, folderHistory.get(key) ?? EMPTY_HISTORY);
        }
      }
      const winner = chooseCurrentCopy(candidates, historyForKey);
      if (winner !== null) {
        chosen.set(key, {
          folder: winner.folder,
          inProjectFolder: rawCandidates.some((candidate) => candidate.isProjectFolder),
        });
      }
    }
    return chosen;
  });

  const readFolderSummaries = Effect.fn("ZbanIssueTracker.readFolderSummaries")(function* (
    operation: string,
    scope: string,
    folder: string,
    held: ReadonlyArray<string>,
    chosen: ReadonlyMap<string, ChosenFolder>,
  ) {
    const withFolder = (
      from: string,
      issues: ReadonlyArray<IssueSummary>,
    ): ReadonlyArray<ResolvedIssueSummary> => issues.map((issue) => ({ issue, folder: from }));
    const readScope = (fallbackKeys: ReadonlyArray<string>) =>
      fallbackKeys.length === 0
        ? Effect.succeed<ReadonlyArray<ResolvedIssueSummary>>([])
        : run(operation, scope, (at) => getIssues({ ...at, keys: fallbackKeys })).pipe(
            Effect.map((page) => withFolder(scope, page.issues)),
          );
    const inProject = (subset: ReadonlyArray<string>) =>
      subset.filter((key) => chosen.get(key)?.inProjectFolder === true);
    if (folder === scope) {
      return yield* run(operation, scope, (at) => getIssues({ ...at, keys: held })).pipe(
        Effect.map((page) => withFolder(scope, page.issues)),
      );
    }
    return yield* run(operation, folder, (at) => getIssues({ ...at, keys: held })).pipe(
      Effect.flatMap(({ issues, warnings }) => {
        const returned = new Set(issues.map((issue) => issue.id.toLowerCase()));
        const warned = warningIssueKeys(warnings);
        const fallbackKeys = inProject(held.filter((key) => warned.has(key) || !returned.has(key)));
        return readScope(fallbackKeys).pipe(
          Effect.map((fallback) => [...withFolder(folder, issues), ...fallback]),
        );
      }),
      Effect.catchIf(
        ({ reason }) => reason !== "missing-tool",
        () => readScope(inProject(held)),
      ),
    );
  });

  const readRawSummaries = Effect.fn("ZbanIssueTracker.readRawSummaries")(function* (
    operation: string,
    scope: string,
    named: ReadonlyArray<string>,
  ) {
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
    const found = yield* Effect.forEach(
      groups,
      ([folder, held]) => readFolderSummaries(operation, scope, folder, held, chosen),
      { concurrency: 4 },
    );
    return found.flat();
  });

  const listResolvedIssues = Effect.fn("ZbanIssueTracker.listResolvedIssues")(function* (
    operation: string,
    scope: string,
    status: ReadonlyArray<IssueStatus>,
    search: string | undefined,
  ) {
    const query: ZbanCall<Awaited<ReturnType<typeof listIssues>>> = (at) =>
      listIssues({ ...at, status, search });
    const matching = yield* run(operation, scope, query);
    const linkedMap = yield* threads.linkedWorktrees({ scope });
    const linkedKeys = [...linkedMap.keys()].filter(isIssueKey);
    const chosenLinked: ReadonlyMap<string, ChosenFolder> =
      linkedKeys.length === 0 ? new Map() : yield* chooseFolders(scope, linkedKeys, linkedMap);
    const overridesByFolder = new Map<string, string[]>();
    for (const [linkedKey, choice] of chosenLinked) {
      if (choice.folder === scope) continue;
      const held = overridesByFolder.get(choice.folder);
      if (held === undefined) overridesByFolder.set(choice.folder, [linkedKey]);
      else held.push(linkedKey);
    }
    const overlays = yield* Effect.forEach(
      overridesByFolder,
      ([folder, held]) =>
        run(operation, folder, query).pipe(
          Effect.flatMap((page) =>
            Effect.gen(function* () {
              const heldSet = new Set(held);
              const warned = warningIssueKeys(page.warnings);
              const issues = page.issues.filter((issue) => {
                const id = issue.id.toLowerCase();
                return heldSet.has(id) && !warned.has(id);
              });
              const returned = new Set(issues.map((issue) => issue.id.toLowerCase()));
              const succeeded = yield* Effect.filter(
                held,
                (id) => {
                  if (warned.has(id)) return Effect.succeed(false);
                  if (returned.has(id)) return Effect.succeed(true);
                  return Effect.zipWith(
                    fileExists(path.join(folder, ".zban", `${id}.md`)),
                    fileExists(path.join(folder, ".zban", "archive", `${id}.md`)),
                    (active, archived) => active || archived,
                  );
                },
                { concurrency: 8 },
              );
              return { folder, succeeded, issues };
            }),
          ),
          Effect.orElseSucceed(() => null),
        ),
      { concurrency: 4 },
    );
    const succeededOverrides = new Set<string>();
    for (const overlay of overlays) {
      if (overlay === null) continue;
      for (const heldKey of overlay.succeeded) succeededOverrides.add(heldKey);
    }
    const issues = new Map<string, IssueSummary>();
    const folderByKey = new Map<string, string>();
    for (const issue of matching.issues) {
      const id = issue.id.toLowerCase();
      if (!succeededOverrides.has(id)) {
        issues.set(id, issue);
        folderByKey.set(id, scope);
      }
    }
    for (const overlay of overlays) {
      if (overlay === null) continue;
      for (const issue of overlay.issues) {
        const id = issue.id.toLowerCase();
        issues.set(id, issue);
        folderByKey.set(id, overlay.folder);
      }
    }
    return { issues, folderByKey, chosenLinked };
  });

  const loadUpdateTimes = (scope: string, folders: Iterable<string>) => {
    const unique = [...new Set(folders)];
    if (unique.length === 0) {
      return Effect.succeed(new Map<string, ReadonlyMap<string, string>>());
    }
    return projects.issueUpdateTimes({ root: scope, folders: unique });
  };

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
      const labelled = (issue: IssueSummary) => {
        const names = toLabels(issue).map((label) => label.name);
        return wanted.every((name) => names.includes(name));
      };

      const status = STATUSES[input.state];
      const search = input.query?.trim();
      const key = search?.toLowerCase();
      const {
        issues: found,
        folderByKey,
        chosenLinked,
      } = yield* listResolvedIssues("listIssues", input.scope, status, search || undefined);
      // zban searches titles and bodies, never keys.
      if (key !== undefined && isIssueKey(key)) {
        const resolved = chosenLinked.get(key);
        const named =
          resolved !== undefined
            ? yield* readFolderSummaries(
                "listIssues",
                input.scope,
                resolved.folder,
                [key],
                chosenLinked,
              )
            : yield* readRawSummaries("listIssues", input.scope, [key]);
        for (const { issue, folder } of named) {
          const id = issue.id.toLowerCase();
          if (input.state === "all" || issue.state === input.state) {
            found.set(id, issue);
            folderByKey.set(id, folder);
          }
        }
      }
      // Each call reads the whole folder anyway, so pages are cut here, after the label filter.
      const filtered = [...found.entries()].filter(([, issue]) => labelled(issue));
      const resolvedItems = filtered.map(([id, issue]) => ({
        id,
        issue,
        folder: folderByKey.get(id) ?? input.scope,
      }));
      const updateTimes = yield* loadUpdateTimes(
        input.scope,
        resolvedItems.map(({ folder }) => folder),
      );
      const sort = input.sort ?? "updated";
      const { cursor } = input;
      const rest = resolvedItems
        .map(({ id, issue, folder }) =>
          toSummary(input.scope, issue, updateTimes.get(folder)?.get(id)),
        )
        .filter((issue) => cursor === undefined || positionOf(issue, sort) < cursor)
        .sort((a, b) => {
          const left = positionOf(a, sort);
          const right = positionOf(b, sort);
          return left < right ? 1 : left > right ? -1 : 0;
        });
      const items = rest.slice(0, input.limit);
      const last = items.at(-1);
      return {
        items,
        nextCursor:
          rest.length > items.length && last !== undefined ? positionOf(last, sort) : null,
      };
    }),

    listCandidates: Effect.fn("ZbanIssueTracker.listCandidates")(function* (input) {
      yield* requireScope("listCandidates", input.scope);
      const { issues } = yield* listResolvedIssues(
        "listCandidates",
        input.scope,
        STATUSES.all,
        undefined,
      );
      const names = new Set<string>();
      for (const issue of issues.values()) {
        for (const label of toLabels(issue)) names.add(label.name);
      }
      return {
        labels: [...names]
          .sort((a, b) => a.localeCompare(b))
          .map((name) => ({ name, color: null, description: null })),
        assignees: [],
        truncated: false,
      };
    }),

    getIssueSummaries: Effect.fn("ZbanIssueTracker.getIssueSummaries")(function* (input) {
      yield* requireScope("getIssueSummaries", input.scope);
      const raw = yield* readRawSummaries("getIssueSummaries", input.scope, input.keys);
      const updateTimes = yield* loadUpdateTimes(
        input.scope,
        raw.map(({ folder }) => folder),
      );
      return raw.map(({ issue, folder }) =>
        toSummary(input.scope, issue, updateTimes.get(folder)?.get(issue.id.toLowerCase())),
      );
    }),

    getIssue: Effect.fn("ZbanIssueTracker.getIssue")(function* (input) {
      const key = input.key.toLowerCase();
      if (!isIssueKey(key))
        return yield* failure("getIssue", "not-found", `${input.key} is not a zban key.`);
      yield* requireScope("getIssue", input.scope);
      const linkedThreads = yield* threads.linkedTo({ scope: input.scope, key });
      const linkedPaths = [
        ...new Set(
          linkedThreads.flatMap(({ worktreePath }) =>
            worktreePath === null ? [] : [worktreePath],
          ),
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
      const loaded = yield* run("getIssue", choice.folder, (at) => getIssue({ ...at, key })).pipe(
        Effect.map((issue) => ({ issue, folder: choice.folder })),
        Effect.catchIf(
          ({ reason }) =>
            reason !== "missing-tool" && choice.folder !== input.scope && choice.inProjectFolder,
          () =>
            run("getIssue", input.scope, (at) => getIssue({ ...at, key })).pipe(
              Effect.map((issue) => ({ issue, folder: input.scope })),
            ),
        ),
      );
      const { issue } = loaded;
      const updateTimes = yield* loadUpdateTimes(input.scope, [loaded.folder]);
      const summary = toSummary(input.scope, issue, updateTimes.get(loaded.folder)?.get(key));
      const scopeIssue =
        loaded.folder !== input.scope && choice.inProjectFolder
          ? yield* run("getIssue", input.scope, (at) => getIssue({ ...at, key })).pipe(
              Effect.orElseSucceed(() => null),
            )
          : null;
      const reverseSource =
        loaded.folder === input.scope ? issue : (scopeIssue ?? EMPTY_REVERSE_LINKS);
      const projectFolderClosed =
        loaded.folder === input.scope
          ? summary.state.category === "closed"
          : !choice.inProjectFolder
            ? false
            : scopeIssue?.state === "closed";
      const relations = collectIssueRelations(issue, reverseSource);
      const refKeys = referencedIssueKeys(relations);
      const linked = new Map<string, IssueSummary>();
      if (refKeys.length > 0) {
        const linkedSummaries = yield* readRawSummaries("getIssue", input.scope, refKeys).pipe(
          Effect.orElseSucceed((): ReadonlyArray<ResolvedIssueSummary> => []),
        );
        for (const { issue: item } of linkedSummaries) linked.set(item.id.toLowerCase(), item);
      }
      // Safe while edit is false; enabling edits later must strip this generated footer, including its <!-- zban-footer --> marker, first.
      const body = formatIssueBody({ scope: input.scope, issue, relations, linked });
      const calls = yield* threads.issueCalls({
        threadIds: linkedThreads.map(({ id }) => id),
        key,
      });
      return {
        ...summary,
        ...issueActivity(
          { ...summary, projectFolderClosed, body: issue.body },
          linkedThreads,
          calls,
          input.scope,
        ),
        body,
        viewer: null,
        viewerPermissions: READ_ONLY,
        states: [],
        commentsCursor: null,
        events: [],
      };
    }),

    getComments: () => Effect.succeed({ comments: [], nextCursor: null }),
  };
  return api;
});
