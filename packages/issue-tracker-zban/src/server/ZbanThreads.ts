import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";

/** A T3 thread that an issue is linked to. */
export interface LinkedThread {
  readonly id: ThreadId;
  readonly model: string;
  readonly linkedAt: string;
  /** What the thread that delegated this one asked it to be, or null for any other thread. */
  readonly role: string | null;
  /** How its latest run stands, or null before the first. */
  readonly run: "active" | "completed" | "failed" | "stopped" | null;
}

/** The threads that issues are linked to. The server reads them from its own database. */
export class ZbanThreads extends Context.Service<
  ZbanThreads,
  {
    /** Empty if they cannot be read, as an issue is worth showing without them. */
    readonly linkedTo: (issue: {
      readonly scope: string;
      readonly key: string;
    }) => Effect.Effect<ReadonlyArray<LinkedThread>>;
  }
>()("@t3tools/issue-tracker-zban/server/ZbanThreads") {}
