# zban issue tracker

---

<a id="01MB1QTEZDH6BFESP97ZY5X6HM"></a>

## A zban key links to a thread and opens in the issue panel

| Type           | Requirement                                            |
| -------------- | ------------------------------------------------------ |
| ID             | REQ-ZBAN-ISSUES                                        |
| Status         | Accepted                                               |
| Contributes to | [GOAL-1](decisions.mara.md#01MB1PGJSR2TDFYMB9ZQZM1D0J) |

In a project bound to zban, link_issue, read_issue and list_issues take a key such as bor-y8rasw. The issue panel shows the issue's title, status, labels and body. T3 Code offers no control that would change the issue, and no link to a web page that does not exist. In a project that is not bound to zban, link_issue and read_issue refuse a zban key as untracked and never look it up on the git host. A text search still reaches every tracker of the project.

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

A thread in a worktree reads the project folder's issues. An issue that exists only on the worktree's branch is not found until it is merged. A project can bind several folders, and a bare key is looked up in each.

T3 Code ignores the case of a scope, so two projects whose paths differ only by case are both refused; otherwise each could show the other's issues.

The tracker reads through the typed functions of `@convesoft/zban` and runs the zban on the server's PATH, as T3 Code runs gh or glab. The desktop build then packs no second native program, and issues are read by the version that wrote them. zban does not run on Windows and its package does not install there, so neither does this fork.

Non-goals: writing issues; binding a project without a choice in Settings.

Rejected: a folder path typed into the credential field (one fake secret per folder, hidden behind dots); a single scope that stands for the current project (the issue list reads each scope once, so two projects would show one project's issues); parsing `zban --json` here (zban owns its bindings); packing the zban program with the server (native files need edits to upstream's build scripts).
