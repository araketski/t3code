# zban issue tracker

---

<a id="01MB1QTEZDH6BFESP97ZY5X6HM"></a>

## A zban key links to a thread and opens in the issue panel

| Type           | Requirement                                            |
| -------------- | ------------------------------------------------------ |
| ID             | REQ-ZBAN-ISSUES                                        |
| Status         | Accepted                                               |
| Contributes to | [GOAL-1](decisions.mara.md#01MB1PGJSR2TDFYMB9ZQZM1D0J) |

A project whose root folder holds .zban/ needs no setup, unless Settings holds another choice for it. In such a project, or one bound to a zban folder, link_issue, read_issue and list_issues take a key such as bor-y8rasw. They also find an issue that exists only in one of the project's worktrees. The issue panel shows the issue's title, status, labels and body. T3 Code offers no control that would change the issue, and no link to a web page that does not exist. In any other project, link_issue and read_issue refuse a zban key as untracked and never look it up on the git host. A text search still reaches every tracker of the project.

In a chat message, a key in backticks opens the issue panel if the thread's project reads that issue. So does a Markdown link to the zban:// address that link_issue returns, for a folder of any T3 project. Both stay plain text without such an issue, and no zban address reaches a browser.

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

Every thread reads the project folder's issues. A key that the folder does not hold is looked up in the project's other worktrees, as git verifies them, so an issue can be linked before its branch is merged. Of several copies the file changed last wins. That can be an older revision checked out later, but zban records no update time and commit dates miss uncommitted edits. Its link names the project folder and keeps working after the merge. If both hold the issue, the project folder wins, so a status changed on a branch shows only after the merge. The issue list shows the project folder's issues. A project can bind several folders, and a bare key is looked up in each.

T3 Code ignores the case of a scope, so two projects whose paths differ only by case are both refused; otherwise each could show the other's issues.

The tracker reads through the typed functions of `@convesoft/zban` and runs the zban on the server's PATH, as T3 Code runs gh or glab. The desktop build then packs no second native program, and issues are read by the version that wrote them. zban does not run on Windows and its package does not install there, so neither does this fork.

Non-goals: writing issues; turning zban off for a project that holds .zban/.

Rejected: reading the thread's own worktree first (tracker calls name a project and no thread, so it needs changes to upstream's contracts, caches and clients); a folder path typed into the credential field (one fake secret per folder, hidden behind dots); a single scope that stands for the current project (the issue list reads each scope once, so two projects would show one project's issues); parsing `zban --json` here (zban owns its bindings); packing the zban program with the server (native files need edits to upstream's build scripts).
