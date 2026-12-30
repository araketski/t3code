// oxlint-disable-next-line effecttsgo/node-builtin-import -- Pure synchronous git blob hashing has no Effect runtime.
import * as NodeCrypto from "node:crypto";

export interface IssueCopyCandidate {
  readonly folder: string;
  readonly isProjectFolder: boolean;
  readonly blobHash: string;
  readonly mtimeMs: number;
}

export function gitBlobHash(bytes: Uint8Array): string {
  return NodeCrypto.createHash("sha1")
    .update(`blob ${bytes.byteLength}\0`)
    .update(bytes)
    .digest("hex");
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
