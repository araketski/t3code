import type {
  IssueDetail,
  IssueState,
  IssueSummary,
  IssueTrackerKind,
} from "@t3tools/contracts/issue";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { CircleCheckIcon, CircleDotIcon, CircleSlashIcon, TicketIcon } from "lucide-react";
import type { ComponentType } from "react";

import { cn } from "~/lib/utils";
import { JiraIcon, LinearIcon, ZbanIcon, type Icon } from "~/components/Icons";
import { getSourceControlPresentationForKind } from "~/sourceControlPresentation";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { ZbanIssueHeader } from "./ZbanIssueHeader";
import { ZbanIssueLinkSections, type IssueSectionsProps } from "./ZbanIssueLinkSections";
import { zbanIssueAuthoredBody } from "@t3tools/client-runtime/zban-issue-footer";

export const IssueGlyph = { issue: CircleDotIcon } as const;

type HeaderExtra = ComponentType<{ detail: IssueDetail }>;

/** Name and mark per standalone tracker kind; one missing here falls back to its kind and a ticket. */
const STANDALONE_TRACKERS: Partial<
  Record<
    string,
    {
      providerName: string;
      Icon: Icon;
      HeaderExtra?: HeaderExtra;
      /** Sections after the description, for parts of the body the tracker draws itself. */
      Sections?: ComponentType<IssueSectionsProps>;
      /** The description to show when `Sections` draws part of the body. */
      displayBody?: (body: string) => string;
    }
  >
> = {
  linear: { providerName: "Linear", Icon: LinearIcon },
  jira: { providerName: "Jira", Icon: JiraIcon },
  zban: {
    providerName: "zban",
    Icon: ZbanIcon,
    HeaderExtra: ZbanIssueHeader,
    Sections: ZbanIssueLinkSections,
    displayBody: zbanIssueAuthoredBody,
  },
};

/** A standalone tracker's own item in the issue header, such as zban's progress meter. */
export function IssueHeaderExtra({ detail }: { readonly detail: IssueDetail }) {
  const HeaderExtra = STANDALONE_TRACKERS[detail.tracker]?.HeaderExtra;
  return HeaderExtra ? <HeaderExtra detail={detail} /> : null;
}

/** A standalone tracker's own sections after the description, such as zban's links. */
export function IssueSectionsExtra(props: IssueSectionsProps) {
  const Sections = STANDALONE_TRACKERS[props.detail.tracker]?.Sections;
  return Sections ? <Sections {...props} /> : null;
}

/** The description to show: the body without the parts that a tracker's sections draw. */
export function issueDisplayBody(detail: IssueDetail): string {
  return STANDALONE_TRACKERS[detail.tracker]?.displayBody?.(detail.body) ?? detail.body;
}

/** A git host's tracker wears the host's own icon and name; a standalone tracker wears its kind. */
export function issueTrackerPresentation(tracker: IssueTrackerKind | string) {
  if (sourceControlClients.find(tracker) !== undefined) {
    return getSourceControlPresentationForKind(tracker);
  }
  return STANDALONE_TRACKERS[tracker] ?? { providerName: tracker, Icon: TicketIcon };
}

/** A null author is a deleted account, except from zban, which names no people. */
export const showsIssueAuthor = (issue: Pick<IssueSummary, "author"> & { tracker: string }) =>
  issue.author !== null || issue.tracker !== "zban";

/**
 * Open and completed borrow the ink the pull-request states use for open and merged, so green
 * and violet mean the same thing on both pages; closed any other way than completed wears a
 * draft's grey, because work that stopped must not look like work that finished. The tracker's own state name is the label,
 * so a workflow tracker's "In Review" reads as itself.
 */
export function issueStatePresentation(state: IssueState) {
  if (state.category === "open") {
    return {
      ...PULL_REQUEST_STATE_PRESENTATION.open,
      label: state.name,
      Icon: CircleDotIcon,
    };
  }
  if (state.closeReason !== undefined && state.closeReason !== "completed") {
    return {
      ...PULL_REQUEST_STATE_PRESENTATION.draft,
      label: state.name,
      Icon: CircleSlashIcon,
    };
  }
  return {
    ...PULL_REQUEST_STATE_PRESENTATION.merged,
    label: state.name,
    Icon: CircleCheckIcon,
  };
}

export function IssueStateGlyph({ state, className }: { state: IssueState; className?: string }) {
  const presentation = issueStatePresentation(state);
  return (
    <Tooltip>
      {/* The list row is itself a button, so the trigger stays a span. */}
      <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
        <presentation.Icon
          role="img"
          aria-label={presentation.label}
          className={cn("size-4 shrink-0", presentation.toneClassName, className)}
        />
      </TooltipTrigger>
      <TooltipPopup>{presentation.label}</TooltipPopup>
    </Tooltip>
  );
}
