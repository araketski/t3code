import { zbanIssueLinkGroups } from "@t3tools/client-runtime/zban-issue-footer";
import type { IssueDetail, IssueRef } from "@t3tools/contracts/issue";
import { useGT } from "gt-react";

import { textDirection } from "~/textDirection";

import { PullRequestSection } from "../pullRequest/PullRequestSummaryTab";
import { PullRequestMetaLine } from "../pullRequest/pullRequestPresentation";
import { IssueStateGlyph } from "./issuePresentation";

interface IssueSectionsProps {
  readonly detail: IssueDetail;
  readonly reference: IssueRef;
  /** Prefix for each section's remembered open state. */
  readonly openKey: string;
  readonly onSelectIssue: (reference: IssueRef & { readonly url: string }) => void;
}

/**
 * A standalone tracker's own sections after the description, such as zban's links.
 * Kept out of issuePresentation: ChatMarkdown imports that, and these sections import ChatMarkdown.
 */
export function IssueSectionsExtra(props: IssueSectionsProps) {
  return props.detail.tracker === "zban" ? <ZbanIssueLinkSections {...props} /> : null;
}

/** A zban issue's links, one section per relation, drawn like the linked pull requests. */
function ZbanIssueLinkSections({ detail, reference, openKey, onSelectIssue }: IssueSectionsProps) {
  const gt = useGT();
  const labels: Record<string, string> = {
    Parent: gt`Parent`,
    Children: gt`Children`,
    "Blocked by": gt`Blocked by`,
    Blocks: gt`Blocks`,
    Related: gt`Related`,
    "Discovered from": gt`Discovered from`,
    Discovered: gt`Discovered`,
  };
  return zbanIssueLinkGroups(detail.body).map((group) => (
    <PullRequestSection
      key={`${detail.url}:${group.label}`}
      name={`zban-${group.label}`}
      openKey={`${openKey}:zban:${group.label}`}
      title={labels[group.label] ?? group.label}
    >
      <div className="flex flex-col gap-1">
        {group.links.map((link) => {
          const body = (
            <>
              {link.state === null ? null : <IssueStateGlyph state={link.state} />}
              <span
                className="min-w-0 flex-1 truncate text-sm"
                dir={textDirection(link.title ?? link.key)}
              >
                {link.title ?? link.key}
              </span>
              <PullRequestMetaLine className="shrink-0 text-xs text-muted-foreground">
                {link.tasks === null ? null : (
                  <span className="tabular-nums">
                    {gt`${{ done: link.tasks.done }} of ${{ total: link.tasks.total }} tasks`}
                  </span>
                )}
                <span>{link.key}</span>
              </PullRequestMetaLine>
            </>
          );
          const url = link.url;
          return url === null ? (
            <div key={link.key} className="flex w-full items-center gap-2 px-2 py-1.5">
              {body}
            </div>
          ) : (
            <button
              key={link.key}
              type="button"
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent"
              onClick={() => onSelectIssue({ ...reference, key: link.key.toUpperCase(), url })}
            >
              {body}
            </button>
          );
        })}
      </div>
    </PullRequestSection>
  ));
}
