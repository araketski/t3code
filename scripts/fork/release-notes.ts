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

// apps/desktop/src/updates/releaseNotes.ts reads this layout for the Update popover: a line with
// the counts, bullets, the "Plus N more" heading, then one "Full changelog" block that it skips.
const DETAILS = /<details>\s*<summary>\s*Full changelog\s*<\/summary>([\s\S]*?)<\/details>/i;

// GitHub notifies everyone a release mentions, and upstream's contributors have no part in the fork.
const withoutMentions = (text: string) => text.replace(/(?<![\w`/.])@(?=[a-z\d])/gi, "");

const sum = (texts: ReadonlyArray<string>, pattern: RegExp) =>
  texts.reduce((total, text) => total + Number(pattern.exec(text)?.[1] ?? 0), 0);

function composeReleaseNotes(
  version: string,
  previousTag: string,
  nightlies: ReadonlyArray<Release>,
): string {
  if (nightlies.length === 0) {
    return `No upstream changes since ${previousTag}, only changes of the fork.`;
  }
  const notes = nightlies.map(({ tag_name, body }) => {
    const text = withoutMentions((body ?? "").replaceAll("\r\n", "\n"));
    const details = DETAILS.exec(text);
    return {
      tag: tag_name,
      summary: details ? text.slice(0, details.index) : "",
      changes: (details?.[1] ?? text).trim(),
    };
  });
  const summaries = notes.map(({ summary }) => summary);
  const changes = sum(summaries, /^\*\*v\S+\*\* · (\d+) changes?\b/m);
  const more = sum(summaries, /^### Plus (\d+) more /m);
  const bullets = summaries.flatMap((summary) => summary.match(/^- .+$/gm) ?? []);
  const source = nightlies.length === 1 ? "upstream" : `${nightlies.length} upstream nightlies`;

  const render = (withChanges: boolean) =>
    [
      `**v${version}** · ${changes > 0 ? `${changes} changes` : "Changes"} from ${source}`,
      bullets.join("\n"),
      more > 0 ? `### Plus ${more} more bug fixes and performance improvements.` : "",
      "<details>\n<summary>Full changelog</summary>",
      ...notes.flatMap(({ tag, changes: list }) => [
        `## [${tag}](https://github.com/pingdotgg/t3code/releases/tag/${tag})`,
        withChanges ? list : "",
      ]),
      "</details>",
    ]
      .filter((part) => part !== "")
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
