// oxlint-disable-next-line effecttsgo/node-builtin-import -- Pure synchronous git blob hashing has no Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

export type GitHashAlgorithm = "sha1" | "sha256";

export interface IssueCopyCandidate {
  readonly folder: string;
  readonly isProjectFolder: boolean;
  readonly blobHash: string;
  readonly mtimeMs: number;
}

export function gitBlobHash(bytes: Uint8Array, algorithm: GitHashAlgorithm = "sha1"): string {
  return NodeCrypto.createHash(algorithm)
    .update(`blob ${bytes.byteLength}\0`)
    .update(bytes)
    .digest("hex");
}

export function detectHashAlgorithm(
  histories: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>,
): GitHashAlgorithm {
  for (const byKey of histories.values()) {
    for (const blobs of byKey.values()) {
      for (const sha of blobs) {
        if (sha.length === 64) return "sha256";
        if (sha.length === 40) return "sha1";
      }
    }
  }
  return "sha1";
}

export function issueHistoryLogArgs(
  head: string,
  zbanPrefix: string,
  keys: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const pathspecs = keys.flatMap((key) => [
    `${zbanPrefix}${key}.md`,
    `${zbanPrefix}archive/${key}.md`,
  ]);
  return [
    "--literal-pathspecs",
    "-c",
    "core.quotePath=false",
    "log",
    "--root",
    "-m",
    "--no-renames",
    "--raw",
    "-z",
    "--no-abbrev",
    "--format=",
    head,
    "--",
    ...pathspecs,
  ];
}

export function toIsoUtc(value: string | number): string {
  if (typeof value === "number") {
    return DateTime.formatIso(DateTime.makeUnsafe(value));
  }
  const parsed = DateTime.make(value);
  return Option.isSome(parsed) ? DateTime.formatIso(parsed.value) : value;
}

export function issueUpdateTimesLogArgs(head: string, zbanPrefix: string): ReadonlyArray<string> {
  return [
    "--literal-pathspecs",
    "log",
    "--diff-merges=combined",
    "--format=tformat:%x1e%ct",
    "--diff-filter=AMCT",
    "--name-only",
    "-z",
    "--no-renames",
    head,
    "--",
    zbanPrefix,
  ];
}

export function issueKeyFromPath(filePath: string, zbanPrefix: string): string | null {
  if (!filePath.startsWith(zbanPrefix)) return null;
  const rest = filePath.slice(zbanPrefix.length);
  const name = rest.startsWith("archive/") ? rest.slice("archive/".length) : rest;
  if (name.includes("/") || !name.endsWith(".md")) return null;
  return name.slice(0, -3).toLowerCase();
}

// @mara implements REQ-ZBAN-ISSUES
export function parseIssueUpdateTimes(stdout: string, zbanPrefix: string): Map<string, string> {
  const times = new Map<string, string>();
  let currentIso: string | null = null;
  for (const token of stdout.split("\0")) {
    if (token.length === 0) continue;
    const cleaned = token.startsWith("\n") ? token.slice(1) : token;
    if (cleaned.startsWith("\x1e")) {
      const raw = cleaned.slice(1);
      const seconds = Number.parseInt(raw, 10);
      currentIso =
        Number.isFinite(seconds) && /^\d+$/.test(raw.trim()) ? toIsoUtc(seconds * 1000) : null;
      continue;
    }
    if (currentIso === null) continue;
    const key = issueKeyFromPath(cleaned, zbanPrefix);
    if (key !== null && !times.has(key)) times.set(key, currentIso);
  }
  return times;
}

export function dirtyIssuePathsStatusArgs(zbanPrefix: string): ReadonlyArray<string> {
  return [
    "--literal-pathspecs",
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--",
    zbanPrefix,
  ];
}

// @mara implements REQ-ZBAN-ISSUES
export function parseDirtyIssuePaths(
  stdout: string,
  zbanPrefix: string,
): ReadonlyArray<{ readonly key: string; readonly relativePath: string }> {
  const paths: Array<{ readonly key: string; readonly relativePath: string }> = [];
  const tokens = stdout.split("\0");
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.length < 4 || token[2] !== " ") continue;
    const x = token[0]!;
    const y = token[1]!;
    const filePath = token.slice(3);
    if (x === "R" || x === "C") index += 1;
    if (y === "D" || (x === "D" && y === " ")) continue;
    const key = issueKeyFromPath(filePath, zbanPrefix);
    if (key !== null) paths.push({ key, relativePath: filePath });
  }
  return paths;
}

// @mara implements REQ-ZBAN-ISSUES
export function mergeIssueUpdateTimes(
  committed: ReadonlyMap<string, string>,
  dirty: ReadonlyArray<{ readonly key: string; readonly mtimeMs: number }>,
): Map<string, string> {
  const times = new Map<string, string>(committed);
  const dirtyTimes = new Map<string, string>();
  for (const { key, mtimeMs } of dirty) {
    const iso = toIsoUtc(mtimeMs);
    const previous = dirtyTimes.get(key);
    if (previous === undefined || iso > previous) dirtyTimes.set(key, iso);
  }
  for (const [key, iso] of dirtyTimes) times.set(key, iso);
  return times;
}

export function parseIssueHistoryBlobs(
  stdout: string,
  zbanPrefix: string,
): Map<string, Set<string>> {
  const blobs = new Map<string, Set<string>>();
  const tokens = stdout.split("\0");
  for (let index = 0; index < tokens.length;) {
    const meta = tokens[index];
    if (meta === undefined || !meta.startsWith(":")) {
      index += 1;
      continue;
    }
    const filePath = tokens[index + 1];
    index += 2;
    if (filePath === undefined) continue;
    const key = issueKeyFromPath(filePath, zbanPrefix);
    if (key === null) continue;
    const parts = meta.slice(1).split(" ");
    let set = blobs.get(key);
    for (const sha of [parts[2], parts[3]]) {
      if (sha === undefined || sha === "" || /^0+$/.test(sha)) continue;
      if (set === undefined) {
        set = new Set();
        blobs.set(key, set);
      }
      set.add(sha);
    }
  }
  return blobs;
}

/** Lowercase issue keys named by zban warning paths (such as `.zban/app-a.md`). */
export function warningIssueKeys(
  warnings: ReadonlyArray<{ readonly path: string }>,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const warning of warnings) {
    const normalized = warning.path.replaceAll("\\", "/");
    const match = normalized.match(/(?:^|\/)\.zban\/(?:archive\/)?([^/]+)\.md$/i);
    if (match?.[1] !== undefined) keys.add(match[1].toLowerCase());
  }
  return keys;
}

// @mara implements REQ-ZBAN-ISSUES
// @mara implements ADR-5
export function chooseCurrentCopy(
  candidates: ReadonlyArray<IssueCopyCandidate>,
  historyBlobsByFolder: ReadonlyMap<string, ReadonlySet<string>>,
): IssueCopyCandidate | null {
  const first = candidates[0];
  if (first === undefined) return null;
  if (candidates.every((candidate) => candidate.blobHash === first.blobHash)) {
    return candidates.find((candidate) => candidate.isProjectFolder) ?? first;
  }
  const isNewer = (a: IssueCopyCandidate, b: IssueCopyCandidate): boolean => {
    const histA = historyBlobsByFolder.get(a.folder);
    const histB = historyBlobsByFolder.get(b.folder);
    if (histA === undefined || histB === undefined) return false;
    return histA.has(b.blobHash) && !histB.has(a.blobHash);
  };
  const winners = candidates.filter((candidate) =>
    candidates.every((other) => other.blobHash === candidate.blobHash || isNewer(candidate, other)),
  );
  const winner = winners.find((candidate) => candidate.isProjectFolder) ?? winners[0];
  if (winner !== undefined) return winner;
  const projectFolder = candidates.find((candidate) => candidate.isProjectFolder);
  if (projectFolder !== undefined) return projectFolder;
  let latest = first;
  for (const candidate of candidates) {
    if (candidate.mtimeMs > latest.mtimeMs) latest = candidate;
  }
  return latest;
}
