# zban issue tracker

---

<a id="01MB1QTEZDH6BFESP97ZY5X6HM"></a>

## A zban key links to a thread and opens in the issue panel

| Type           | Requirement                                            |
| -------------- | ------------------------------------------------------ |
| ID             | REQ-ZBAN-ISSUES                                        |
| Status         | Accepted                                               |
| Contributes to | [GOAL-1](decisions.mara.md#01MB1PGJSR2TDFYMB9ZQZM1D0J) |

A project whose root folder holds .zban/ needs no setup, unless Settings holds another choice for it. In such a project, or one bound to a zban folder, link_issue, read_issue and list_issues take a key such as bor-y8rasw. They also find an issue that exists only in one of the project's worktrees. The issue panel shows the issue's title, status, labels and body. Statuses read Draft, To do, In progress, Done and Cancelled wherever T3 Code shows them, and read_issue returns the same names. T3 Code offers no control that would change the issue, and no link to a web page that does not exist. In any other project, link_issue and read_issue refuse a zban key as untracked and never look it up on the git host. A text search still reaches every tracker of the project.

When an issue is linked to threads with verified worktrees of the project, the issue panel, the status beside a linked thread, and the issue list all show the current copy chosen from the project folder and those worktrees, committed or uncommitted. A copy is newer than another when the other copy's content appears earlier in its git history and the reverse is not true. An uncommitted edit counts as the last step of that history. If one copy is newer than every other copy with different content, that copy is current. Otherwise the project folder copy is current. An issue missing from the project folder uses the same rule across all verified project worktrees that hold it, and falls back to the file changed last if git cannot decide.

read_issue returns the body with a generated footer: task progress (such as "3 of 5 tasks") from the current copy when the issue has tasks, and a Links part when the issue has links in either direction. An epic's Links start with its child progress (such as "8 of 9 closed") and its children with each child's task progress, followed by parent, blockers, blocked issues, related issues, and discovery links. The issue panel shows the description without that footer and draws each relation as its own collapsible section after it, such as Children or Blocked by, with one row per linked issue like the linked pull requests: state icon, title, task progress and key. The rows come only from the generated footer, never from text the issue's author wrote. Own outgoing links come from the current copy, reverse incoming links come from the project folder (so a child created in a worktree appears under its epic only after merge), and each linked issue's title, status, and task count come from that linked issue's current copy. Each resolved link uses the issue's zban:// address so clicking it opens that issue in the panel.

The tracker returns the types, non-default priorities, and tags in use through listCandidates so the issue list filter menu offers zban labels. The issue panel renders no label editing control for read-only zban issues, and the server refuses label edits.

Each issue's update time comes from its chosen current copy: the file's modification time when uncommitted (modified or untracked in git), otherwise the commit time of the latest commit (including conflict resolutions in merges) that touched the issue file in that folder's HEAD history, falling back to the issue's creation time outside git, for gitignored `.zban/` folders, or when history is truncated or cannot be read. The issue list sorts newest first by update time (or by creation time when requested) with the display key as tie-breaker and UTC ISO cursors so pages neither repeat nor skip an issue.

In a chat message, and in the body or comments of a pull request or issue, a key in backticks opens the issue panel if the project reads that issue. So does a Markdown link to the zban:// address that link_issue returns, for a folder of any T3 project. Both stay plain text without such an issue, and no zban address reaches a browser. Each such link shows the linked issue's state icon before it. An issue opens in one panel tab whatever the letter case of its key, and the tab shows zban's lowercase key.

The issue panel's header shows a task meter, such as 3 of 5, for an issue with tasks, taken from zban's own count in the generated footer, and none for an issue without tasks. Text that the issue's author wrote never feeds a meter. An epic whose children are all found also shows a meter of its closed children, such as 8 of 9 closed, beside any task meter.

---

<a id="01MB24ED8ZZMR5DB04FHP55CMM"></a>

## The issue panel shows which threads work on a zban issue

| Type           | Requirement                                            |
| -------------- | ------------------------------------------------------ |
| ID             | REQ-ZBAN-ACTIVITY                                      |
| Status         | Accepted                                               |
| Contributes to | [GOAL-1](decisions.mara.md#01MB1PGJSR2TDFYMB9ZQZM1D0J) |

Activity holds entries for the threads linked to the issue and for the recorded zban MCP `create_issue` and `update_issue` calls those threads made for the issue, oldest first.

Each recorded call gives at most one entry attributed to the model of the run that made the call (or the thread's model if unavailable), with a clickable link to the thread. Activity reports issue creation, status changes, ticked and unticked tasks (with task names), appended sections (with the section heading when present and folded text), title renames, link additions and removals, description edits (folded before and after) and rewrites (folded text), handoff notes (folded text), and priority, tag, and type changes. Failed calls and bookkeeping-only calls (such as removing a handoff note alone) produce no entry. A call matches an issue only by its own `input.id` (for `update_issue`) or created `output` `id` (for `create_issue`), never by a mention elsewhere in the call. Recorded calls are history only and never change fields outside Activity.

A linked thread that a lead delegated with a role keeps its role entry ("Working on it in", "Reviewed in", or its failure/stop state), where "Reviewed" means that the review ended, not that it approved. Any other linked thread shows "Linked from" unless that thread already has a recorded change or closing entry in Activity.

A closed issue has one "Closed" entry at the closing time from the issue file. When a recorded call closed the issue, that single "Closed" entry names the call's thread and model, and the call's own entry leaves the closing out (or is omitted when closing was its only change). An earlier closing that was undone stays an ordinary status change.

Limits: edits made through the `zban` shell command, by hand, on another machine, or in threads not linked to the issue are absent; an entry can describe a change absent from the current copy (such as from an abandoned worktree); a link change appears only in the Activity of the issue modified by the call.

Assignees names the models of the linked implementation threads that run now, or else those of linked threads without a role that run now. It names no reviewer, tester or researcher, and nobody once the project folder copy is closed and the current copy is closed. A worktree copy marked done before merge still names running threads until the project folder copy is closed.

The issue panel lists pull requests linked to the issue's linked threads (excluding dismissed stack links), with their state and `closesIssue: false`. From a thread linked only to this issue (counting issues of any tracker), every linked pull request is included; from a thread linked to multiple issues, only pull requests whose title or head branch explicitly names this issue's key (case-insensitive, key-bounded), or that the issue's current copy names by URL (also a sub-page of it) or as a standalone `#<number>` or `PR #<number>`, are included. A number counts only when exactly one pull request of the linked threads has it. An inline link target such as `(#3)`, an HTML entity such as `&#3;`, a colour that runs into letters such as `#3b82f6`, and another repository's `owner/repo#3` never count. This keeps pull requests of other issues on the same thread off this issue. Duplicate pull requests across threads are merged by canonical host-aware identity preferring the freshest snapshot, and pull requests without a snapshot default to open with `#<number>` as title. Clicking one opens T3 Code's pull request view under the project that owns its repository, and the host's page when no project can read it.

T3 Code writes none of this to the issue. If it cannot read the threads or their stored calls, the issue opens without them. The entries are as fresh as the panel, which does not follow a running thread live.

---

<a id="01MB1QTEZD7DC6J7WQ8NMA35ZH"></a>

## The zban connection is the server's own disk

| Type           | Decision                                               |
| -------------- | ------------------------------------------------------ |
| ID             | ADR-5                                                  |
| Status         | Accepted                                               |
| Contributes to | [GOAL-1](decisions.mara.md#01MB1PGJSR2TDFYMB9ZQZM1D0J) |
| Justifies      | [REQ-ZBAN-ISSUES](#01MB1QTEZDH6BFESP97ZY5X6HM)         |

zban has no account and no token, so its tracker descriptor is marked local. A local tracker is always connected, stores nothing in the secret store and shows no credential form. Its scopes are the root folders of the T3 projects that hold .zban/, named by absolute path, and it refuses any other folder. A client therefore cannot use an issue reference to read elsewhere on the server's disk.

A project with no saved choice reads its own folder. A choice in Settings, such as Linear, Jira or another zban folder, replaces it. zban folders, automatic or chosen, come after the git host, so an issue filed without a scope still goes there. The automatic folder has no off switch: the issues are read-only, and choosing something else replaces it.

One shared copy choice serves the panel, linked-thread status, and the issue list. For an issue present in the project folder, candidates are the project folder and the git-verified worktrees of threads linked to that issue, read from disk whether committed or uncommitted. For an issue absent from the project folder, candidates are all git-verified worktrees of the project that hold it. Git blob history along each worktree's HEAD decides which copy is newer, with an uncommitted edit treated as the latest step after HEAD. When git cannot pick a unique newest copy, the project folder copy wins, or the file changed last wins when the project folder lacks the issue. A link always names the project folder so it keeps working after merge. A project can bind several folders, and a bare key is looked up in each.

T3 Code ignores the case of a scope, so two projects whose paths differ only by case are both refused; otherwise each could show the other's issues.

The tracker reads through the typed functions of `@convesoft/zban` and runs the zban on the server's PATH, as T3 Code runs gh or glab. The desktop build then packs no second native program, and issues are read by the version that wrote them. zban does not run on Windows and its package does not install there, so neither does this fork.

Non-goals: writing issues; turning zban off for a project that holds .zban/.

A linked thread's role comes from its first message, which T3 Code opens with a line such as "Act as the review sub-agent for this task." for a child on this server or another one. T3 Code stores the role nowhere else that names the child exactly. A brief that starts with a slash command gets no such line, so its thread counts as one without a role. If upstream rewords the line, the test fails, as it builds the line with upstream's own function.

Rejected: an issue field on `delegate_task` (upstream edits and model-facing text); naming threads whose brief or messages mention the key (a guess, and some keys appear in hundreds of threads); choosing among worktree copies by file modification time when git can decide (a checkout resets file times); choosing by stored zban calls or link order (calls miss shell edits, and a reviewer linked last can hold an older copy); passing a thread ID into upstream tracker contracts (needs changes to upstream contracts, caches and clients, while linked-thread worktrees are already on the server); a folder path typed into the credential field (one fake secret per folder, hidden behind dots); a single scope that stands for the current project (the issue list reads each scope once, so two projects would show one project's issues); parsing `zban --json` here (zban owns its bindings); packing the zban program with the server (native files need edits to upstream's build scripts).
