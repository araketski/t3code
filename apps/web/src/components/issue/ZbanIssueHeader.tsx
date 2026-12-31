import { zbanTaskProgress } from "@t3tools/client-runtime/zban-task-progress";
import type { IssueDetail } from "@t3tools/contracts/issue";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";

// Above this, one slot per task is too thin to read, so the bar fills instead.
const MAX_SEGMENTS = 12;

/** A zban issue's header extra: a compact meter for the tasks in its body. */
export function ZbanIssueHeader({ detail }: { readonly detail: IssueDetail }) {
  const gt = useGT();
  const { done, total } = zbanTaskProgress(detail.body);
  if (total === 0) return null;
  const fill = "bg-foreground/72";
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
        {gt`${{ done }} of ${{ total }} tasks`}
      </span>
      <div
        role="meter"
        aria-label={gt`Task progress`}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="flex h-1 w-16 gap-0.5"
      >
        {total <= MAX_SEGMENTS ? (
          Array.from({ length: total }, (_, index) => (
            <span
              key={index}
              className={cn("flex-1 rounded-full", index < done ? fill : "bg-muted")}
            />
          ))
        ) : (
          <span className="flex-1 overflow-hidden rounded-full bg-muted">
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
