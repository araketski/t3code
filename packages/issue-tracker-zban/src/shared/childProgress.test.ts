import { describe, expect, it } from "vite-plus/test";

import { formatChildrenHeading, readChildProgress } from "./childProgress.ts";

describe("childProgress", () => {
  it("round trips the formatted heading", () => {
    expect(readChildProgress(formatChildrenHeading(8, 9))).toEqual({ closed: 8, total: 9 });
  });

  it("returns null without the heading or with the count-less heading", () => {
    expect(readChildProgress("Plain body.\n")).toBeNull();
    expect(readChildProgress("**Children**\n- `app-aaaaaa`")).toBeNull();
  });

  it("reads the last heading when the body has a typed line before the footer", () => {
    const body = [
      "**Children** (1 of 2 closed)",
      "",
      "---",
      "",
      formatChildrenHeading(3, 4),
      "- `app-aaaaaa`",
    ].join("\n");
    expect(readChildProgress(body)).toEqual({ closed: 3, total: 4 });
  });
});
