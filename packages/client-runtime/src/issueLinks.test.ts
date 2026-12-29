import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { IssueTrackerAccountId, IssueTrackerKind } from "@t3tools/contracts/issue";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { describe, expect, it } from "vite-plus/test";

import { mayContainStandaloneIssueLink, resolveIssueLinkTarget } from "./issueLinks.ts";
import { zbanIssueLinks } from "./zbanIssueLinks.ts";

const project = (id: string, repository: string, origin?: string) =>
  ({
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("env"),
    repositoryIdentity: {
      canonicalKey: `github.com/${repository}`,
      provider: SourceControlProviderKind.make("github"),
      displayName: repository,
      owner: repository.split("/")[0],
      name: repository.split("/")[1],
      ...(origin ? { origin: { canonicalKey: `github.com/${origin}`, displayName: origin } } : {}),
    },
  }) as never;

describe("resolveIssueLinkTarget", () => {
  const projects = [project("p1", "acme/api"), project("p2", "acme/web")];

  it.each([
    {
      name: "reads an issue through the project bound to its repository",
      url: "https://github.com/acme/web/issues/7",
      expected: { projectId: "p2", scope: "acme/web", key: "7" },
    },
    {
      name: "lends a project on the same host to a repository no project is bound to",
      url: "https://github.com/other/repo/issues/9",
      expected: { projectId: "p1", scope: "other/repo", key: "9" },
    },
  ])("$name", ({ url, expected }) => {
    const target = resolveIssueLinkTarget({ url, projects });
    expect(target?.ref).toMatchObject({ tracker: "github", host: "github.com", ...expected });
  });

  it("reads a Linear link through the project bound to its team, else any bound to Linear", () => {
    const trackers = {
      trackers: [
        {
          tracker: IssueTrackerKind.make("linear"),
          displayName: "Linear",
          host: "linear.app",
          scopeNoun: "team",
          credential: { label: "Personal API key", helpUrl: null },
          connected: true,
          account: "julius",
          detail: null,
          workspace: "acme",
          scopes: [],
        },
      ],
      bindings: {
        [ProjectId.make("p1")]: { tracker: IssueTrackerKind.make("linear"), scope: "API" },
        [ProjectId.make("p2")]: {
          tracker: IssueTrackerKind.make("linear"),
          scope: "WEB",
          additionalScopes: ["DOCS"],
        },
      },
    };
    const resolve = (url: string) => resolveIssueLinkTarget({ url, projects, trackers });
    expect(resolve("https://linear.app/acme/issue/WEB-17/fix-it")?.ref).toEqual({
      projectId: "p2",
      tracker: "linear",
      host: "linear.app",
      scope: "WEB",
      key: "WEB-17",
    });
    expect(resolve("https://linear.app/acme/issue/DOCS-4")?.ref).toMatchObject({
      projectId: "p2",
      scope: "DOCS",
    });
    expect(resolve("https://linear.app/acme/issue/OPS-3")?.ref).toMatchObject({
      projectId: "p1",
      scope: "OPS",
      key: "OPS-3",
    });
    expect(resolve("https://linear.app.evil.example/acme/issue/WEB-17")).toBeNull();
    // Team keys repeat across workspaces; only the connected one's links are its issues.
    expect(resolve("https://linear.app/othercorp/issue/WEB-17")).toBeNull();
    expect(
      resolveIssueLinkTarget({ url: "https://linear.app/acme/issue/WEB-17", projects }),
    ).toBeNull();

    // A second account reaches its own workspace, through only the projects bound with it.
    const accountId = IssueTrackerAccountId.make("second");
    const [p1, p2] = [ProjectId.make("p1"), ProjectId.make("p2")];
    const both = (url: string) =>
      resolveIssueLinkTarget({
        url,
        projects,
        trackers: {
          ...trackers,
          accounts: [{ ...trackers.trackers[0]!, accountId, workspace: "othercorp" }],
          bindings: { [p1]: trackers.bindings[p1]! },
          accountBindings: { [p2]: { ...trackers.bindings[p2]!, accountId } },
        },
      })?.ref.projectId;
    expect([
      both("https://linear.app/othercorp/issue/WEB-17"),
      both("https://linear.app/acme/issue/WEB-17"),
    ]).toEqual(["p2", "p1"]);
  });

  // @mara verifies REQ-ZBAN-ISSUES
  // @mara verifies ADR-5
  it("reads a zban link only in a folder the server offers", () => {
    const zban = IssueTrackerKind.make("zban");
    const [p1, p2] = [ProjectId.make("p1"), ProjectId.make("p2")];
    const trackers = {
      trackers: [
        {
          tracker: zban,
          displayName: "zban",
          host: "zban",
          scopeNoun: "folder",
          local: true,
          credential: { label: "Nothing to enter", helpUrl: null },
          connected: true,
          account: "me",
          detail: null,
          scopes: ["/work/my app", "/work/web", "/work/other"].map((key) => ({ key, name: key })),
        },
      ],
      bindings: {
        [p1]: { tracker: zban, scope: "/work/my app" },
        [p2]: { tracker: zban, scope: "/work/web", additionalScopes: ["/work/my app"] },
      },
    };
    expect(zbanIssueLinks("app-k3x9mq", p2, trackers)).toEqual([
      "zban:///work/web/app-k3x9mq",
      "zban:///work/my%20app/app-k3x9mq",
    ]);
    const resolve = (url: string) => resolveIssueLinkTarget({ url, projects, trackers })?.ref;
    expect(resolve("zban:///work/my%20app/app-k3x9mq")).toEqual({
      projectId: "p1",
      tracker: "zban",
      host: "zban",
      scope: "/work/my app",
      key: "APP-K3X9MQ",
    });
    expect(resolve("zban:///work/web/app-k3x9mq")).toMatchObject({ projectId: "p2" });
    // No project is bound to this folder, so any project reads it.
    expect(resolve("zban:///work/other/app-k3x9mq")).toMatchObject({
      projectId: "p1",
      scope: "/work/other",
    });
    expect(
      resolveIssueLinkTarget({
        url: "zban:///work/web/app-k3x9mq",
        projects,
        trackers: { ...trackers, bindings: {} },
        preferredProjectId: p2,
      })?.ref,
    ).toMatchObject({ projectId: "p2", scope: "/work/web" });
    for (const url of [
      "zban:///etc/app-k3x9mq",
      "zban:///work/web/../../etc/app-k3x9mq",
      "zban:///work/web/nested/app-k3x9mq",
      "zban://host/work/web/app-k3x9mq",
      "zban:///work/web/app-k3x9mq?x=1",
    ])
      expect(resolve(url)).toBeUndefined();
  });

  it.each([
    "https://github.com.evil.example/acme/web/issues/7",
    "https://github.com/acme/web/pull/7",
  ])("leaves %s an ordinary link", (url) => {
    expect(resolveIssueLinkTarget({ url, projects })).toBeNull();
  });
});

describe("mayContainStandaloneIssueLink", () => {
  it.each([
    ["[issue](https://linear.app/acme/issue/WEB-17)", true],
    ["[issue](https://github.com/acme/web/issues/7)", false],
  ])("classifies %s as %s", (text, expected) => {
    expect(mayContainStandaloneIssueLink(text)).toBe(expected);
  });
});
