---
title: Open a zban issue from a link in the chat, like a pull request
status: in-progress
type: feature
discovered_from: t3f-8b9rk2
created_at: 2026-12-29T23:17:41Z
---

The owner asked: "could the issue be linked as a PR when you mention it?" When an agent names a zban issue in a reply, the owner wants to click it and see it in the issue panel.

Today a Markdown link to `zban:///<folder>/<key>` loses its address:

- `markdownUrlTransform` in `apps/web/src/components/chat/markdownUrlTransform.ts` drops the `zban:` scheme.
- `parseStandaloneIssueLink` in `packages/client-runtime/src/issueLinks.ts` knows only Linear links, so `resolveIssueLinkTarget` returns null.
- `resolveStandaloneIssueLink` needs a saved binding, and a project's own `.zban/` now works without one.

`link_issue` returns the `zban://` address, so an agent already has it.

- [ ] A zban link in a reply opens the issue panel, for a project with and without a saved binding
- [ ] A zban link that no project here can read stays harmless text or a clear error, and never opens in a browser
- [ ] Agents know to write the link: decide between the tool's description and turning a bare key into a link

## Live test

On a dev build with the replay provider, a key in backticks and a written `zban://` link both opened the issue panel, by mouse and by keyboard. This held with the project's own folder found automatically and with a second folder saved in Settings. An unknown key, the word `dev-server` (it has the form of a key), a link to `/etc` and a link to a missing issue stayed plain text. The page held no `zban:` `href`.

A key inside a web link stayed that link's label. The server trace shows two `issues.summaries` calls for a message with nine keys and links, one per folder.
