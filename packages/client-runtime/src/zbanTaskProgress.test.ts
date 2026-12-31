import { describe, expect, it } from "vite-plus/test";

import { zbanTaskProgress } from "./zbanTaskProgress.ts";

describe("zbanTaskProgress", () => {
  it.each([
    { name: "empty body", body: "", done: 0, total: 0 },
    { name: "no checkboxes", body: "Some text\n\n- a bullet\n", done: 0, total: 0 },
    {
      name: "dash markers, space and x",
      body: "- [ ] one\n- [x] two\n- [X] three\n- [ ] four\n- [x] five\n",
      done: 3,
      total: 5,
    },
    {
      name: "star, plus and numbered markers with indentation",
      body: "* [x] star\n+ [ ] plus\n  1. [X] one\n\t2) [ ] two\n",
      done: 2,
      total: 4,
    },
    {
      name: "fenced backtick block is skipped",
      body: "- [x] real\n```md\n- [ ] fake\n- [x] fake\n```\n- [ ] also real\n",
      done: 1,
      total: 2,
    },
    {
      name: "indented and tilde fences are skipped",
      body: "  ```\n  - [ ] fake\n  ```\n~~~\n- [x] fake\n~~~\n- [x] real\n",
      done: 1,
      total: 1,
    },
    {
      name: "unclosed fence runs to the end",
      body: "- [x] real\n```\n- [ ] fake\n",
      done: 1,
      total: 1,
    },
    {
      name: "longer closing fence closes the block",
      body: "````\n```\n- [ ] fake\n````\n- [ ] real\n",
      done: 0,
      total: 1,
    },
    {
      name: "generated footer without a checkbox does not count",
      body: "- [x] one\n- [ ] two\n\n**Tasks:** 3 of 5 tasks\n",
      done: 1,
      total: 2,
    },
  ])("$name", ({ body, done, total }) => {
    expect(zbanTaskProgress(body)).toEqual({ done, total });
  });
});
