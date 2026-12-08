# Session center

Groups conversations by **status** instead of by folder, adds an archived list you can restore from, and archives idle conversations in the background.

## What it changes in the sidebar

`sidebar.workspaces` is a single-occupant slot, so a second section cannot be added beside the shipped workspace groups. This bundle therefore **takes over the left column**: it disables the shipped `ui-sidebar` package and registers its own shell, which declares the same holes — brand row, panel list, Settings foot, footer actions, and the workspace region. Every other plugin keeps landing where it expects, and the shipped workspace browser still renders in its usual place.

The shell reproduces the shipped chrome: brand row, New Session button, global panel rows, the collapse rail, the scroll region, and Settings. Only two things are new.

### 1. Recent sessions (最近会话)

A block directly above the workspace browser, collapsible to one line with the chevron, and **each group collapses on its own** so a long archived list cannot push the workspace browser out of reach. Groups are shown only when non-empty:

| Group | Meaning |
|---|---|
| Favorites (收藏) | Conversations you starred. |
| Running (运行中) | A turn, job, or subagent is still working. |
| Waiting for you (等待你的回应) | An approval, a plan review, or a question is pending. |
| Unread completions (完成未读) | A run finished while you were looking elsewhere. |
| Recently active (最近活跃) | The most recently used, newest first. |
| Archived (已归档) | Restored from here. |

The header count is **running + waiting for you + unread completions** — the work that may need you. Favorites, recently active, and archived are your own bookkeeping and stay out of it.

A group shows six rows and then offers **Show the other N**. Each click reveals six more, and once everything is visible the same row becomes **Show less** and returns the group to six. That keeps a 100-entry archived list from burying the workspace browser.

A reveal lasts only while its group stays open: collapse and reopen the group and it is back to six rows, and folding the whole block resets every group the same way. This matches the shipped browser, which resets a Workspace's watermark when the Workspace is folded.

A row shows a status dot, its title, and how long ago it was last used; clicking opens it, and hovering reveals ☆. A running conversation shows a small turning arc instead of a dot, and a conversation whose composer still holds unsent text shows a small pencil.

**Search** sits at the top of the block. Typing filters titles and working-directory paths instantly and locally, across every workspace and including archived conversations. After the phrase settles, the Host's message-content index is asked too and its snippets appear under the matching rows.

That second layer is the index the shipped browser already searches, so this bundle adds no scanning. **It is off by default**: the shared composition mounts `session-query-sqlite` with `openAt: never`, which answers every search with `SEARCH_DISABLED` and never opens SQLite — the shipped sidebar search has the same limit. To turn content search on, add one row to the profile's `cordis.patch.yml` (a later patch layer overrides the base row by id):

```yaml
- id: session-query-sqlite
  config:
    path: ':memory:'
    openAt: first-search
```

With it, the bounds are the Host's: the whole transcript is indexed — there is no "last N messages" window — but at most 20 sessions come back per query, snippets run to 240 characters, and matching is **token-based, not substring**. The index tokenizes raw text with SQLite's `unicode61`, which treats an unbroken Chinese run as one token and the query as one literal phrase, so `会话中心` does not find `DSH会话中心插件实现` while `DSH会话` does. English words, numbers and Chinese the text already separated by spaces or punctuation all match.

Two filters narrow the results further. Only the **current surface** is searched, so events shadowed by a compaction or rewrite are skipped; and a session is returned only when its **best match is a `user/message` or `assistant/message`**. Tool calls, tool results, todos and turn errors are all indexed, yet a session whose best match lands on one of those is filtered out, so a search for a past stack trace usually finds nothing. The block reports a switched-off index once (with `search.disabled`) and then stops asking.

**Right-clicking a row opens the shipped Session menu**, so pinning, renaming, forking, copying the id and archiving all behave exactly as they do in the workspace browser — this bundle renders it rather than reimplementing it, so permission checks and shortcuts stay intact.

**Mark unread** is the one action this bundle adds. The Host exposes no writable unread flag: its own `completionUnread` is set only when a run finishes while the conversation is off-screen. So the bookmark is browser-local, stored beside the drafts, and shown as an unread dot until you open the conversation — at which point it clears itself, wherever the click came from. The item is registered on the shared Session menu, so it also appears in the workspace browser's own context menu.

The pencil is read from the browser's own draft store: the conversation layer persists each draft as `{ draft, view, viewRequest }` under `dsh.conversation.<id>` in `localStorage`, so the marker needs no listener on another conversation and cannot disturb it. It is decoration only — if a future build renames that key the pencil stops appearing and nothing else changes.

Hovering a row for a moment shows a card with the facts the row has no room for: the full title, the conversation's working directory, how long ago it was used, and its current state — the same information the shipped workspace browser puts on its own hover card. The card renders outside the sidebar so the scrolling list cannot clip it, and it ignores pointer events so it never blocks a click.

If this installation's client does not expose the portal API the card needs, the same facts fall back to the row's native tooltip instead of the card silently disappearing.

An archived row is listed greyed and stays clickable, so you can open it to look, and it keeps a **restore** button visible at all times rather than only on hover. Restoring returns it to its recorded workspace position — the shipped behaviour, since archiving clears the pin, is that a favorite must be starred again.

Groups deliberately overlap. A conversation that is both starred and running appears in both lists, because each answers a different question. Only Archived is exclusive, since an archived conversation cannot be opened until it is restored.

### 2. Session center page (会话中心)

Its own sidebar entry, opening a full-width page with the same six sections plus per-row ☆ and archive buttons. Use it when you want the whole picture at once rather than the compact block.

## How favorites work

Favorites use DeepSeek Harness's own **pin**, not a separate list. A starred conversation also leads its workspace in the workspace browser, so both surfaces agree.

One consequence follows from shipped behaviour: **archiving clears a pin**. If you restore a starred conversation, star it again. The automatic sweep therefore skips favorites, so a starred conversation is never archived out from under you.

## Automatic archiving

A sweep runs shortly after startup and then on an interval. It archives a conversation only when **all** of these hold:

- it is not live in this process (nothing running, no pending interaction, not open);
- it has a recorded working directory and is not a subagent transcript;
- it is not already archived;
- it is not a favorite (unless `skipPinned` is false);
- its last user prompt is older than `maxIdleDays`;
- its idle time is known from the stored projection checkpoint.

Anything the sweep cannot measure is left alone. A conversation that still reports running work is skipped rather than force-stopped, because stopping work is your decision, not a background task's.

Archived conversations stay visible in both the block and the page, so no notification is needed.

## Configuration

Edit `cordis.patch.yml` in your profile and reload:

| Field | Default | Meaning |
|---|---|---|
| `autoArchive` | `true` | Set `false` to disable the sweep; everything else keeps working. |
| `maxIdleDays` | `3` | Archive after this many days without a prompt. |
| `sweepIntervalMinutes` | `30` | Minutes between sweeps. |
| `initialDelaySeconds` | `60` | Wait before the first sweep after startup. |
| `skipPinned` | `true` | Leave favorites alone. |

## Limitations

- **Archiving is the only cleanup.** DeepSeek Harness has no conversation deletion, so an archived conversation stays on disk and stays restorable.
- **Archived conversations cannot run.** The Host refuses model steps for an archived one until it is restored; the page reports this instead of opening it.
- **The block is hidden in the collapsed rail.** The full list stays reachable from the 会话中心 page.
- **No search or rename here.** Use the shipped workspace browser for those.
- **The block lists at most five rows per group.** The header count is the true total.
