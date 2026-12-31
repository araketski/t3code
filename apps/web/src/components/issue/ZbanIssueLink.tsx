import { resolveIssueLinkTarget } from "@t3tools/client-runtime/issue-links";
import { zbanIssueLinks } from "@t3tools/client-runtime/zban-issue-links";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { IssueTrackerConnectionList } from "@t3tools/contracts/issue";
import { use, type ReactNode } from "react";

import type { useOpenIssueLink } from "~/lib/openIssueLink";
import type { useProjects } from "~/state/entities";
import { issueEnvironment } from "~/state/issues";
import { issueTrackerEnvironment } from "~/state/issueTrackers";
import { cn } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";

import { MarkdownLinkContext } from "../chat/ChatMarkdownMedia";
import { IssueLinkPreview } from "./IssueLinkPreview";
import { issueStatePresentation } from "./issuePresentation";

interface ZbanIssueLinkProps {
  readonly environmentId: EnvironmentId;
  /** The environment's projects. */
  readonly projects: ReturnType<typeof useProjects>;
  /** The project whose issues a key names. */
  readonly projectId: ProjectId | undefined;
  /** What the message says: a `zban://` link, or a key alone. */
  readonly source: { readonly url: string } | { readonly key: string };
  readonly copyMarkdown: string;
  readonly openIssueLink: ReturnType<typeof useOpenIssueLink>;
  readonly children: ReactNode;
}

/**
 * A zban issue in a message. It opens the issue panel once the server has found the issue, and is
 * the message's own text until then or without one. The page never holds the address as an `href`,
 * so no click can hand it to a browser. Inside another link, a key is that link's label.
 */
export function ZbanIssueLink(props: ZbanIssueLinkProps) {
  const { environmentId, projects, projectId, source } = props;
  const children = <MarkdownLinkContext value>{props.children}</MarkdownLinkContext>;
  const reads =
    !use(MarkdownLinkContext) &&
    ("url" in source || projects.some(({ id, isScratch }) => id === projectId && !isScratch));
  const trackers = useEnvironmentQuery(
    reads ? issueTrackerEnvironment.connections({ environmentId, input: {} }) : null,
  ).data;
  if (!reads || trackers === null) return children;
  const urls =
    "url" in source
      ? [source.url]
      : projectId === undefined
        ? []
        : zbanIssueLinks(source.key, projectId, trackers);
  return (
    <FirstFound {...props} trackers={trackers} urls={urls}>
      {children}
    </FirstFound>
  );
}

function FirstFound({
  urls: [url, ...others],
  ...props
}: ZbanIssueLinkProps & {
  readonly urls: ReadonlyArray<string>;
  readonly trackers: IssueTrackerConnectionList;
}) {
  return url === undefined ? props.children : <FoundOrNext {...props} url={url} others={others} />;
}

function FoundOrNext({
  url,
  others,
  ...props
}: ZbanIssueLinkProps & {
  readonly url: string;
  readonly others: ReadonlyArray<string>;
  readonly trackers: IssueTrackerConnectionList;
}) {
  const { environmentId, projects, projectId, trackers, copyMarkdown, openIssueLink } = props;
  const target = resolveIssueLinkTarget({ url, projects, trackers, preferredProjectId: projectId });
  // A summary, not the detail: a long message's keys are read together, and the panel reads its own.
  // A server without zban summaries answers null, so the message keeps its plain text.
  const issue = useEnvironmentQuery(
    target && issueEnvironment.linked(environmentId, target.ref, [target.ref.tracker]),
  );
  if (target === null || issue.data === null)
    return target === null || issue.isSuccess || issue.error !== null ? (
      <FirstFound {...props} urls={others} />
    ) : (
      props.children
    );
  const state = issueStatePresentation(issue.data.state);
  const open = (event: { preventDefault: () => void; stopPropagation: () => void }) =>
    openIssueLink(
      {
        metaKey: false,
        ctrlKey: false,
        preventDefault: () => event.preventDefault(),
        stopPropagation: () => event.stopPropagation(),
      },
      url,
      environmentId,
      trackers,
      projectId,
    );
  return (
    <IssueLinkPreview
      originalUrl={url}
      target={{ environmentId, input: target.ref }}
      link={
        <a
          role="link"
          tabIndex={0}
          className="cursor-pointer [&>code]:text-inherit!"
          data-markdown-copy={copyMarkdown}
          onClick={open}
          onKeyDown={(event) => {
            if (event.key === "Enter") open(event);
          }}
        >
          {/* The bare icon: the hover card around the link already names the state. */}
          <state.Icon
            role="img"
            aria-label={state.label}
            className={cn("mr-1 inline size-3.5 shrink-0 align-[-2px]", state.toneClassName)}
          />
          {props.children}
        </a>
      }
    />
  );
}
