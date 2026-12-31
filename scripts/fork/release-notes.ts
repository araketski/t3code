// oxlint-disable effecttsgo/node-builtin-import -- build-release runs this in checkouts without installed dependencies.
// @mara implements ADR-3
// Writes the notes of a fork release from the notes of the upstream nightlies it adds.
// Usage: release-notes.ts VERSION PREVIOUS_TAG [UPSTREAM_TAG...], newest nightly first, with
// GitHub's list of upstream releases as JSON on standard input.
import * as NodeFS from "node:fs";

interface Release {
  readonly tag_name: string;
  readonly body: string | null;
}

// GitHub accepts 65,535 characters for all inputs of a workflow run.
const MAX_LENGTH = 60_000;
// After a long gap, the newest nightlies are enough. This many summaries stay far below MAX_LENGTH,
// and build-release's single page of releases always holds them.
const MAX_NIGHTLIES = 20;

// apps/desktop/src/updates/releaseNotes.ts reads this layout for the Update popover: a line with
// the counts, bullets, the "Plus N more" heading, then one "Full changelog" block that it skips.
const DETAILS = /<details>\s*<summary>\s*Full changelog\s*<\/summary>([\s\S]*?)<\/details>/i;

// GitHub notifies everyone a release mentions, and upstream's contributors have no part in the fork.
const withoutMentions = (text: string) => text.replace(/(?<![\w`/.])@(?=[a-z\d])/gi, "");

const countIn = (text: string, pattern: RegExp) => Number(pattern.exec(text)?.[1] ?? 0);

const sum = (counts: ReadonlyArray<number>) => counts.reduce((total, count) => total + count, 0);

function composeReleaseNotes(
  version: string,
  previousTag: string,
  nightlies: ReadonlyArray<Release>,
): string {
  if (nightlies.length === 0) {
    return `No upstream changes since ${previousTag}, only changes of the fork.`;
  }
  const listed = nightlies.slice(0, MAX_NIGHTLIES);
  const notes = listed.map(({ tag_name, body }) => {
    const text = withoutMentions((body ?? "").replaceAll("\r\n", "\n"));
    const details = DETAILS.exec(text);
    const summary = details ? text.slice(0, details.index) : "";
    const list = (details?.[1] ?? text).trim();
    const bullets = summary.match(/^- .+$/gm) ?? [];
    // A few nightlies have only GitHub's own list, without counts or highlights.
    const changes =
      countIn(summary, /^\*\*v\S+\*\* · (\d+) changes?\b/m) ||
      (list.match(/^\* .+ in https:\/\/\S+$/gm)?.length ?? 0);
    const more = bullets.length > 0 ? countIn(summary, /^### Plus (\d+) more /m) : changes;
    return { tag: tag_name, bullets, list, changes, more };
  });
  const bullets = notes.flatMap((note) => note.bullets);
  const changes = sum(notes.map((note) => note.changes));
  const more = sum(notes.map((note) => note.more));
  const source =
    nightlies.length > listed.length
      ? `the newest ${listed.length} upstream nightlies`
      : listed.length === 1
        ? "upstream"
        : `${listed.length} upstream nightlies`;
  const count = changes === 0 ? "Changes" : changes === 1 ? "1 change" : `${changes} changes`;
  const fixes = "bug fixes and performance improvements.";

  const render = (withChanges: boolean) =>
    [
      `**v${version}** · ${count} from ${source}`,
      bullets.join("\n"),
      bullets.length > 0
        ? more > 0 && `### Plus ${more} more ${fixes}`
        : changes > 1 && `**${changes} ${fixes}**`,
      "<details>\n<summary>Full changelog</summary>",
      ...notes.flatMap(({ tag, list }) => [
        `## [${tag}](https://github.com/pingdotgg/t3code/releases/tag/${tag})`,
        withChanges ? list : "",
      ]),
      "</details>",
    ]
      .filter((part) => part !== "" && part !== false)
      .join("\n\n");

  const full = render(true);
  return JSON.stringify(full).length <= MAX_LENGTH ? full : render(false);
}

const [version, previousTag, ...tags] = process.argv.slice(2);
if (!version || !previousTag)
  throw new Error("usage: release-notes.ts VERSION PREVIOUS_TAG [TAG...]");
const releases = JSON.parse(NodeFS.readFileSync(0, "utf8")) as ReadonlyArray<Release>;
const nightlies = tags.map((tag) => {
  const release = releases.find(({ tag_name }) => tag_name === tag);
  if (!release) throw new Error(`no upstream release ${tag}`);
  return release;
});
process.stdout.write(composeReleaseNotes(version, previousTag, nightlies));
