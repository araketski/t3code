import { zbanIssueProgress } from "@t3tools/client-runtime/zban-issue-progress";
import type { IssueDetail } from "@t3tools/contracts/issue";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

// Above this, one slot per task is too thin to read, so the bar fills instead.
const MAX_SEGMENTS = 12;

function ProgressMeter({
  label,
  done,
  total,
  ariaLabel,
}: {
  readonly label: ReactNode;
  readonly done: number;
  readonly total: number;
  readonly ariaLabel: string;
}) {
  const fill = "bg-foreground/72";
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {/* In a narrow panel the label and then the bar give way, so the state and actions stay visible. */}
      <span className="min-w-0 truncate text-xs tabular-nums text-muted-foreground">{label}</span>
      <div
        role="meter"
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="flex h-1 w-16 min-w-6 gap-0.5 overflow-hidden"
      >
        {total <= MAX_SEGMENTS ? (
          Array.from({ length: total }, (_, index) => (
            <span
              key={index}
              className={cn("flex-1 rounded-full", index < done ? fill : "bg-foreground/15")}
            />
          ))
        ) : (
          <span className="flex-1 overflow-hidden rounded-full bg-foreground/15">
            <span
              className={cn("block h-full rounded-full", fill)}
              style={{ width: `${Math.min(100, (done / total) * 100)}%` }}
            />
          </span>
        )}
      </div>
    </div>
  );
}

/** A zban issue's header extra: a compact meter for its closed children and its tasks. */
export function ZbanIssueHeader({ detail }: { readonly detail: IssueDetail }) {
  const gt = useGT();
  const { tasks, children } = zbanIssueProgress(detail.body);
  const showTasks = tasks !== null && tasks.total > 0;
  const showChildren = children !== null && children.total > 0;
  if (!showChildren && !showTasks) return null;
  return (
    <div className="flex min-w-0 items-center gap-2">
      {showChildren ? (
        <ProgressMeter
          label={gt`${{ closed: children.closed }} of ${{ total: children.total }} closed`}
          done={children.closed}
          total={children.total}
          ariaLabel={gt`Child issue progress`}
        />
      ) : null}
      {showChildren && showTasks ? (
        <span aria-hidden="true" className="text-muted-foreground">
          ·
        </span>
      ) : null}
      {showTasks ? (
        <ProgressMeter
          label={gt`${{ done: tasks.done }} of ${{ total: tasks.total }} tasks`}
          done={tasks.done}
          total={tasks.total}
          ariaLabel={gt`Task progress`}
        />
      ) : null}
    </div>
  );
}
