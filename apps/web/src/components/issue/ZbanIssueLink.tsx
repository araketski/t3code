import { resolveIssueLinkTarget } from "@t3tools/client-runtime/issue-links";
import { zbanIssueLinks } from "@t3tools/client-runtime/zban-issue-links";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { IssueTrackerConnectionList } from "@t3tools/contracts/issue";
import type { ReactNode } from "react";

import type { useOpenIssueLink } from "~/lib/openIssueLink";
import { useProjects } from "~/state/entities";
import { issueEnvironment } from "~/state/issues";
import { issueTrackerEnvironment } from "~/state/issueTrackers";
import { useEnvironmentQuery } from "~/state/query";

import { IssueLinkPreview } from "./IssueLinkPreview";

interface ZbanIssueLinkProps {
  readonly environmentId: EnvironmentId;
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
 * so no click can hand it to a browser.
 */
export function ZbanIssueLink(props: ZbanIssueLinkProps) {
  const { environmentId, projectId, source, children } = props;
  const trackers = useEnvironmentQuery(
    issueTrackerEnvironment.connections({ environmentId, input: {} }),
  ).data;
  if (trackers === null) return children;
  const urls =
    "url" in source
      ? [source.url]
      : projectId === undefined
        ? []
        : zbanIssueLinks(source.key, projectId, trackers);
  return <FirstFound {...props} trackers={trackers} urls={urls} />;
}

function FirstFound({
  urls,
  trackers,
  ...props
}: ZbanIssueLinkProps & {
  readonly urls: ReadonlyArray<string>;
  readonly trackers: IssueTrackerConnectionList;
}) {
  const { environmentId, projectId, copyMarkdown, openIssueLink, children } = props;
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const [url, ...others] = urls;
  const target =
    url === undefined
      ? null
      : resolveIssueLinkTarget({ url, projects, trackers, preferredProjectId: projectId });
  const preview = target && { environmentId, input: target.ref };
  const issue = useEnvironmentQuery(preview && issueEnvironment.detail(preview));
  if (url === undefined) return children;
  if (preview === null || (issue.data === null && issue.error !== null))
    return others.length === 0 ? (
      children
    ) : (
      <FirstFound {...props} trackers={trackers} urls={others} />
    );
  if (issue.data === null) return children;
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
    );
  return (
    <IssueLinkPreview
      originalUrl={url}
      target={preview}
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
          {children}
        </a>
      }
    />
  );
}
