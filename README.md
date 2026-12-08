# Session center for DeepSeek Harness

A **Recent sessions** section inside the DSH left sidebar that groups conversations by status instead of by folder, plus a restorable archived list and a background sweep that archives conversations you have not touched for a while.

![status](https://img.shields.io/badge/DSH-0.2.x-blue) ![license](https://img.shields.io/badge/license-MIT-green)

---

## ⚠️ Read this first

This plugin **replaces DeepSeek Harness's left-column shell**. The DSH session region (`sidebar.workspaces`) is a single-occupant slot, so a section cannot be added beside the shipped workspace groups. This bundle therefore disables the shipped `ui-sidebar` package and registers its own shell, which declares the same holes so every other plugin still lands where it expects.

Two consequences you must know:

1. **It cannot coexist with another plugin that owns `sidebar`.** If a second plugin also replaces the left column, one of them will break. Install only one.
2. **A DSH upgrade that changes the `sidebar` contract may require an update here.** If your sidebar breaks after upgrading DSH, disable this bundle first — the shipped shell comes back immediately.

Disabling the bundle is always safe and non-destructive: your sessions, favorites and archives are untouched.

---

## What you get

**Recent sessions block**, above the shipped workspace browser, collapsible to a single line. Each group collapses on its own so a long archived list never buries the workspace browser.

| Group | Meaning |
|---|---|
| Favorites (收藏) | Conversations you starred. |
| Running (运行中) | A turn, job or subagent is still working — shown with a small turning arc. |
| Waiting for you (等待你的回应) | An approval, a plan review or a question is pending. |
| Unread completions (完成未读) | A run finished while you were looking elsewhere. |
| Recently active (最近活跃) | Most recently used, newest first. |
| Archived (已归档) | Greyed, still clickable, with a restore button. |

- The header number counts **running + waiting for you + unread** — the work that may need you.
- A group shows six rows, then **Show the other N**; each click reveals six more. Collapsing and reopening the group returns it to six, as folding the whole block does for every group.
- Hovering a row shows a card with the full title, its working directory, how long ago it was used and its current state — the same facts the shipped browser puts on its own hover card.
- Groups overlap on purpose: a starred conversation that is running appears in both. Only Archived is exclusive.

**Session center page** (会话中心) in the sidebar panel list opens the same six groups as a full page, with per-row favorite and archive buttons.

**Automatic archiving**: a sweep archives conversations idle longer than `maxIdleDays`.

---

## Install

### From GitHub

In DSH open **Plugins → Add plugin** and install the bundle from:

```
github:mrxwwr/dsh-session-center
```

Or from an agent session:

```
plugin_manager action=install_bundle target=github:mrxwwr/dsh-session-center
```

### From a local checkout

```
git clone https://github.com/mrxwwr/dsh-session-center
```

Then **Plugins → Add plugin** and pick the cloned directory, or:

```
plugin_manager action=install_bundle target=/absolute/path/to/dsh-session-center
```

Restart or reload DSH after the first install. The bundle patch disables the shipped sidebar shell, and that change takes effect on the next load.

---

## Configuration

Edit `cordis.patch.yml` in your profile and reload:

| Field | Default | Meaning |
|---|---|---|
| `autoArchive` | `true` | Set `false` to disable the sweep; everything else keeps working. |
| `maxIdleDays` | `3` | Archive after this many days without a prompt. |
| `sweepIntervalMinutes` | `30` | Minutes between sweeps. |
| `initialDelaySeconds` | `60` | Wait before the first sweep after startup. |
| `skipPinned` | `true` | Never archive a favorite. |

### About the automatic sweep

The sweep is **on by default**. The first pass runs about a minute after the plugin loads, and on a long history it can archive many conversations at once. Nothing is deleted — archiving only moves a conversation out of the active list, and every archived conversation is listed under **Archived** with a restore button.

The sweep is deliberately conservative. It archives a conversation only when **all** of these hold:

- it is not live in this process (nothing running, no pending interaction, not open);
- it has a recorded working directory and is not a subagent transcript;
- it is not already archived;
- it is not a favorite;
- its last user prompt is older than `maxIdleDays`;
- its idle time is known from the stored projection checkpoint.

Anything it cannot measure is left alone, and a conversation that still reports running work is skipped rather than force-stopped — stopping work is your decision, not a background task's.

If you would rather opt in, set `autoArchive: false` and turn it on once you are comfortable.

---

## Optional: turn on conversation-content search

The search box works out of the box, but **only against titles and working directories**. That is not a limit of this plugin — it is the deployment default. The shared composition mounts the full-text index with `openAt: never`, so every content search answers `SEARCH_DISABLED` and SQLite is never opened. The shipped sidebar search has exactly the same behaviour.

Content search is opt-in. Add this row to your profile's `cordis.patch.yml` — a later patch layer overrides the base row by `id` — and restart:

```yaml
- id: session-query-sqlite
  config:
    path: ':memory:'
    openAt: first-search
```

`openAt: first-search` opens the index on your first search instead of at startup, so boot is not slowed. With `path: ':memory:'` the index is rebuilt each launch; point it at a file (for example `session-search.sqlite` inside your profile directory) if you would rather build it once.

What you get, and what you still do not:

- content hits across every workspace, **archived conversations included**, with a snippet under each matching row;
- at most **20** sessions per query and snippets of up to **240** characters — the Host's own bounds;
- the whole transcript is indexed, with no "last N messages" window, but matching is **token-based, not substring**: the index uses SQLite's `unicode61` tokenizer over the raw text, so a run of Chinese with no spaces is a *single* token. English words, numbers, and Chinese that the original text separated by spaces or punctuation match; an arbitrary substring inside a longer Chinese run does not — `会话中心` does not find `DSH会话中心插件实现`, while `DSH会话` does;
- two further filters narrow what comes back: only the **current surface** is searched, so events shadowed by a compaction or rewrite are skipped, and a session is returned only when its **best match is a message you or the assistant sent**. Tool calls, tool results and turn errors are indexed, yet a session whose best match lands on one of those is filtered out — so searching for a past stack trace still usually finds nothing.

Delete the row to go back to title matching.

---

## Favorites are DSH pins

Starring uses DeepSeek Harness's own **pin**, not a separate list, so a starred conversation also leads its workspace in the shipped browser and both surfaces agree.

Shipped behaviour follows from that: **archiving clears a pin**. Restore a starred conversation and it must be starred again. The sweep therefore skips favorites, so a starred conversation is never archived out from under you.

---

## Limitations

- **Archiving is the only cleanup.** DSH has no conversation deletion, so an archived conversation stays on disk and stays restorable.
- **Archived conversations cannot run.** The Host refuses model steps for an archived conversation until it is restored.
- **The block hides in the collapsed rail.** The full list stays reachable from the Session center page.
- **No search or rename here.** Use the shipped workspace browser for those.
- **Verified on DSH 0.2.2-rc.5, Windows desktop, zh + en.** The shell reproduces the shipped geometry closely, but macOS-specific chrome (hidden-inset titlebar strip, vibrancy) is untested.

---

## How it works

| File | Role |
|---|---|
| `index.js` | Host half: the idle-archive sweep. Reads the session query backend and the projection cache, then calls the Workspace registry. |
| `client.js` | Client half: the sidebar shell, the Recent sessions block and the Session center page. |
| `cordis.patch.yml` | Disables `ui-sidebar` and inserts the Host row. |
| `locale/*.json` | Plugin display metadata for the Plugin Manager. |
| `docs/DETAIL.md` | The detail page shown in the Plugin Manager. |

The shell reproduces the shipped chrome — brand row, New Session, global panel rows, collapse rail, scroll region with the wheel hand-off the workspace browser needs, and the Settings foot. The workspace browser itself is untouched: it still renders through `sidebar.workspaces`.

The block and the page read the framework's own hooks (`useSessions`, `useSessionStatus`, `useWorkspaces`), so both always agree with the rest of the app. Every action is an existing Workspace remote; this plugin adds no transport of its own.

---

## License

MIT — see [LICENSE](LICENSE).
