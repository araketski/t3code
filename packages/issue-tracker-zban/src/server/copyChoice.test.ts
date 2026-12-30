import { expect, it } from "@effect/vitest";

import {
  chooseCurrentCopy,
  detectHashAlgorithm,
  dirtyIssuePathsStatusArgs,
  gitBlobHash,
  issueHistoryLogArgs,
  issueUpdateTimesLogArgs,
  mergeIssueUpdateTimes,
  parseDirtyIssuePaths,
  parseIssueHistoryBlobs,
  parseIssueUpdateTimes,
  toIsoUtc,
  warningIssueKeys,
  type IssueCopyCandidate,
} from "./copyChoice.ts";

const candidate = (
  folder: string,
  blobHash: string,
  isProjectFolder = false,
  mtimeMs = 0,
): IssueCopyCandidate => ({ folder, isProjectFolder, blobHash, mtimeMs });

const history = (
  entries: Readonly<Record<string, ReadonlyArray<string>>>,
): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(Object.entries(entries).map(([folder, blobs]) => [folder, new Set(blobs)]));

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("hashes bytes exactly as git hashes blobs", () => {
  const encoder = new TextEncoder();
  expect(gitBlobHash(new Uint8Array())).toBe("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
  expect(gitBlobHash(encoder.encode("hello\n"))).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  const text = "héllo\n";
  const bytes = encoder.encode(text);
  expect(bytes.byteLength).toBe(7);
  expect(text.length).toBe(6);
  expect(gitBlobHash(bytes)).toBe("5fb50d3c93474f139362304b663fe44e9d17a26e");
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("returns null when no copy exists", () => {
  expect(chooseCurrentCopy([], new Map())).toBeNull();
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("prefers the project folder when every copy has the same content", () => {
  const worktree = candidate("/wt", "same", false, 50);
  const project = candidate("/project", "same", true, 10);
  expect(chooseCurrentCopy([worktree, project], new Map())).toBe(project);
  expect(chooseCurrentCopy([worktree], new Map())).toBe(worktree);
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("picks a worktree newer than the project folder, committed or uncommitted", () => {
  const project = candidate("/project", "old", true, 0);
  const committed = candidate("/wt", "new", false, 0);
  expect(
    chooseCurrentCopy(
      [project, committed],
      history({ "/project": ["old"], "/wt": ["old", "new"] }),
    ),
  ).toBe(committed);

  const uncommitted = candidate("/wt", "edited", false, 0);
  expect(
    chooseCurrentCopy([project, uncommitted], history({ "/project": ["old"], "/wt": ["old"] })),
  ).toBe(uncommitted);
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("keeps the project folder when its copy is newer than a stale worktree", () => {
  const project = candidate("/project", "new", true, 0);
  const stale = candidate("/wt", "old", false, 0);
  expect(
    chooseCurrentCopy([project, stale], history({ "/project": ["old", "new"], "/wt": ["old"] })),
  ).toBe(project);
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("prefers the project folder after a squash merge of an intermediate worktree copy", () => {
  const project = candidate("/project", "final", true, 0);
  const worktree = candidate("/wt", "intermediate", false, 0);
  expect(
    chooseCurrentCopy(
      [project, worktree],
      history({ "/project": ["final"], "/wt": ["base", "intermediate"] }),
    ),
  ).toBe(project);
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("prefers the project folder when branch and main diverged", () => {
  const project = candidate("/project", "main", true, 0);
  const worktree = candidate("/wt", "branch", false, 0);
  expect(
    chooseCurrentCopy(
      [project, worktree],
      history({ "/project": ["base", "main"], "/wt": ["base", "branch"] }),
    ),
  ).toBe(project);
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("prefers the project folder between parallel worktrees", () => {
  const project = candidate("/project", "p", true, 0);
  const first = candidate("/wt-a", "a", false, 0);
  const second = candidate("/wt-b", "b", false, 0);
  expect(
    chooseCurrentCopy(
      [project, first, second],
      history({ "/project": ["p"], "/wt-a": ["base", "a"], "/wt-b": ["base", "b"] }),
    ),
  ).toBe(project);
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("prefers the project folder on a revert with mutual history", () => {
  const project = candidate("/project", "p", true, 0);
  const worktree = candidate("/wt", "w", false, 0);
  expect(
    chooseCurrentCopy([project, worktree], history({ "/project": ["w", "p"], "/wt": ["p", "w"] })),
  ).toBe(project);
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("picks the git-newest worktree when the project folder lacks the issue, ignoring mtime", () => {
  const newer = candidate("/newer", "newer", false, 10);
  const older = candidate("/older", "older", false, 999);
  expect(
    chooseCurrentCopy(
      [older, newer],
      history({ "/newer": ["older", "newer"], "/older": ["older"] }),
    ),
  ).toBe(newer);
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("falls back to the latest mtime when git cannot order copies missing from the project folder", () => {
  const a = candidate("/a", "a", false, 100);
  const b = candidate("/b", "b", false, 200);
  expect(chooseCurrentCopy([a, b], history({ "/a": ["base", "a"], "/b": ["base", "b"] }))).toBe(b);

  const c = candidate("/c", "c", false, 100);
  expect(chooseCurrentCopy([a, c], history({ "/a": ["base", "a"], "/c": ["base", "c"] }))).toBe(a);
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("never declares a winner from missing folder history", () => {
  const project = candidate("/project", "p", true, 0);
  const worktree = candidate("/wt", "w", false, 999);
  expect(chooseCurrentCopy([project, worktree], history({ "/project": ["p"] }))).toBe(project);
  expect(chooseCurrentCopy([project, worktree], history({ "/wt": ["p", "w"] }))).toBe(project);

  const withHistory = candidate("/a", "newer", false, 100);
  const withoutHistory = candidate("/b", "older", false, 300);
  expect(
    chooseCurrentCopy([withHistory, withoutHistory], history({ "/a": ["older", "newer"] })),
  ).toBe(withoutHistory);
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("picks the worktree whose history contains the project folder copy when worktrees match", () => {
  const project = candidate("/project", "p", true, 0);
  const unrelated = candidate("/unrelated", "w", false, 0);
  const newer = candidate("/newer", "w", false, 0);
  expect(
    chooseCurrentCopy(
      [unrelated, newer, project],
      history({
        "/project": ["p"],
        "/unrelated": ["base", "w"],
        "/newer": ["p", "w"],
      }),
    ),
  ).toBe(newer);
});

// @mara verifies REQ-ZBAN-ISSUES
// @mara verifies ADR-5
it("hashes SHA-256 blobs, parses raw git log tokens, detects algorithm, and reads warning keys", () => {
  const encoder = new TextEncoder();
  const sha256Hello = gitBlobHash(encoder.encode("hello\n"), "sha256");
  expect(sha256Hello).toHaveLength(64);
  expect(sha256Hello).toBe("2cf8d83d9ee29543b34a87727421fdecb7e3f3a183d337639025de576db9ebb4");

  expect(issueHistoryLogArgs("HEAD", "app/.zban/", ["app-a"])).toEqual([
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
    "HEAD",
    "--",
    "app/.zban/app-a.md",
    "app/.zban/archive/app-a.md",
  ]);

  const raw = [
    "",
    ":100644 100644 1111111111111111111111111111111111111111 2222222222222222222222222222222222222222 M",
    "app/.zban/app-a.md",
    ":000000 100644 0000000000000000000000000000000000000000 3333333333333333333333333333333333333333 A",
    "app/.zban/archive/app-a.md",
    ":000000 100644 0000000000000000000000000000000000000000 4444444444444444444444444444444444444444 A",
    "other/.zban/app-a.md",
    "",
  ].join("\0");
  const parsed = parseIssueHistoryBlobs(raw, "app/.zban/");
  expect(parsed.get("app-a")).toEqual(
    new Set([
      "1111111111111111111111111111111111111111",
      "2222222222222222222222222222222222222222",
      "3333333333333333333333333333333333333333",
    ]),
  );

  expect(detectHashAlgorithm(new Map([["/a", new Map([["app-a", new Set([sha256Hello])]])]]))).toBe(
    "sha256",
  );
  expect(detectHashAlgorithm(new Map([["/a", parsed]]))).toBe("sha1");
  expect(detectHashAlgorithm(new Map())).toBe("sha1");

  expect(
    warningIssueKeys([
      { path: "/repo/.zban/app-aaaaaa.md" },
      { path: ".zban/archive/APP-BBBBBB.md" },
      { path: "/repo/.zban/config.toml" },
    ]),
  ).toEqual(new Set(["app-aaaaaa", "app-bbbbbb"]));
});

// @mara verifies REQ-ZBAN-ISSUES
it("normalizes ISO strings, offsets, and epoch milliseconds to UTC", () => {
  expect(toIsoUtc("2024-01-01T00:00:00Z")).toBe("2024-01-01T00:00:00.000Z");
  expect(toIsoUtc("2024-01-01T01:00:00+01:00")).toBe("2024-01-01T00:00:00.000Z");
  expect(toIsoUtc(1704067200000)).toBe("2024-01-01T00:00:00.000Z");
  expect(toIsoUtc("not-a-date")).toBe("not-a-date");
});

// @mara verifies REQ-ZBAN-ISSUES
it("parses issue update times across archive moves and subdirectories", () => {
  expect(issueUpdateTimesLogArgs("HEAD", "sub/.zban/")).toEqual([
    "--literal-pathspecs",
    "log",
    "--diff-merges=combined",
    "--format=tformat:%x1e%ct",
    "--diff-filter=AMCT",
    "--name-only",
    "-z",
    "--no-renames",
    "HEAD",
    "--",
    "sub/.zban/",
  ]);

  const stdout = [
    "stray-before-time.md",
    "\x1e1704070800",
    "\nsub/.zban/archive/t3f-a.md",
    "\x1e1704067200",
    "\nsub/.zban/t3f-a.md",
    "sub/.zban/t3f-b.md",
    "sub/.zban/config.toml",
    "other/.zban/t3f-a.md",
    "\x1e1704074400abc",
    "\nsub/.zban/t3f-c.md",
    "\x1e1704074400",
    "\nsub/.zban/nested/t3f-d.md",
  ].join("\0");
  expect(parseIssueUpdateTimes(stdout, "sub/.zban/")).toEqual(
    new Map([
      ["t3f-a", "2024-01-01T01:00:00.000Z"],
      ["t3f-b", "2024-01-01T00:00:00.000Z"],
    ]),
  );
});

// @mara verifies REQ-ZBAN-ISSUES
it("parses dirty issue paths, skips deleted files and rename sources, and respects subdirectories", () => {
  expect(dirtyIssuePathsStatusArgs("sub/.zban/")).toEqual([
    "--literal-pathspecs",
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--",
    "sub/.zban/",
  ]);

  const stdout = [
    " M sub/.zban/T3F-A.md",
    "A  sub/.zban/t3f-b.md",
    "?? sub/.zban/t3f-c.md",
    "R  sub/.zban/t3f-d-new.md",
    "sub/.zban/t3f-d-old.md",
    " D sub/.zban/t3f-e.md",
    "D  sub/.zban/t3f-f.md",
    " M sub/.zban/archive/t3f-g.md",
    " M other/.zban/t3f-h.md",
    " M sub/.zban/config.toml",
  ].join("\0");
  expect(parseDirtyIssuePaths(stdout, "sub/.zban/")).toEqual([
    { key: "t3f-a", relativePath: "sub/.zban/T3F-A.md" },
    { key: "t3f-b", relativePath: "sub/.zban/t3f-b.md" },
    { key: "t3f-c", relativePath: "sub/.zban/t3f-c.md" },
    { key: "t3f-d-new", relativePath: "sub/.zban/t3f-d-new.md" },
    { key: "t3f-g", relativePath: "sub/.zban/archive/t3f-g.md" },
  ]);
});

// @mara verifies REQ-ZBAN-ISSUES
it("merges committed and dirty update times with newest dirty mtime winning", () => {
  const committed = new Map([
    ["t3f-a", "2024-01-01T00:00:00.000Z"],
    ["t3f-b", "2024-01-02T00:00:00.000Z"],
  ]);
  const merged = mergeIssueUpdateTimes(committed, [
    { key: "t3f-b", mtimeMs: 1704412800000 }, // 2024-01-05
    { key: "t3f-b", mtimeMs: 1704326400000 }, // 2024-01-04 (older dirty entry must not overwrite newer)
    { key: "t3f-c", mtimeMs: 1704240000000 }, // 2024-01-03 (untracked dirty issue)
  ]);
  expect(merged).toEqual(
    new Map([
      ["t3f-a", "2024-01-01T00:00:00.000Z"],
      ["t3f-b", "2024-01-05T00:00:00.000Z"],
      ["t3f-c", "2024-01-03T00:00:00.000Z"],
    ]),
  );
  // Original committed map is not mutated.
  expect(committed.get("t3f-b")).toBe("2024-01-02T00:00:00.000Z");
});
