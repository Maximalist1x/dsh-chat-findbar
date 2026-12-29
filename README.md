# dsh-chat-findbar

<img src="assets/icon-180.png" alt="Chat findbar icon" width="72" align="right">

[Русская версия](README.ru.md)

A Sublime Text–style find bar for the current DeepSeek Harness conversation. Press **Ctrl+F**, type a phrase, and press **Enter** to move from occurrence to occurrence. The right-hand result list and the chat stay in sync, and every hit shows its full sentence.

![Animated preview: searching the chat, cycling matches and synchronized scrolling](assets/demo.gif)

*Illustrative preview: Ctrl+F search, Enter cycling, and the chat and result list moving together. The real panel follows your DSH theme.*

This is a community plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`DSH`).

> **Fork notice.** This project is a fork of [`dsh-content-search`](https://github.com/appthin/dsh-content-search), originally written by [appthin](https://github.com/appthin) and published under the MIT license. The upstream plugin supplies the Event-reading and message-jump groundwork; this fork substantially changes the search corpus, result model, navigation, scrolling and localization. See [Differences from the upstream plugin](#differences-from-the-upstream-plugin). The upstream copyright and license are preserved in [LICENSE](LICENSE).

## Features

- **Ctrl+F** opens the *Search chat* tab in the right sidebar and focuses its input. Press it again to focus an already-open panel.
- **Enter** moves to the next occurrence and **Shift+Enter** to the previous one; navigation wraps at both ends.
- **One occurrence — one result row.** Two occurrences inside one message are two stops. The counter stays exact and shows the position, e.g. `3 of 17`.
- **Full sentences** around every occurrence are shown in the result list — no truncation and no expand/collapse controls. Clicking a row jumps to that occurrence too.
- **Synchronized scrolling.** On every Enter, Shift+Enter or result click, the active result moves to the top of the right-hand list and the chat scrolls the exact occurrence into view, leaving about three lines of context above it whenever possible.
- **One consistent highlight.** Every occurrence is marked with the same yellow color. The current occurrence has no separate brighter tint: synchronized scrolling shows where it is. Whole paragraphs are never filled.
- **Only visible conversation text.** The search corpus contains text blocks of user messages and the final text blocks of assistant messages. Reasoning/thinking blocks, tool calls, tool results, system/developer context and streamed attempts are excluded.
- **Two scopes.** *Whole conversation* (default) loads the visible dialogue of the whole session once and then searches it locally. *Loaded window* searches only messages currently loaded in the chat. Both apply the same visible-text rule.
- **Ctrl+Alt+J** closes the right sidebar column. It uses DSH's shared right-sidebar controller, so it works for any right-sidebar tab, not only the search tab. The bottom workbench is deliberately left untouched. Ctrl+Esc is intentionally not used because Windows reserves it for the Start menu.
- **English by default.** The interface uses English for every DSH locale except `ru`; when DSH itself is running in Russian, the plugin switches to Russian. Plugin metadata, button titles, shortcuts and error messages follow the same rule.

## Installation

Install the published package from the DSH Plugins page, or with the DSH CLI:

```sh
dsh plugin --profile <profile> add dsh-chat-findbar
```

For a local checkout, use **Plugins → Add plugin** with the absolute path to this directory (or the equivalent `plugin_manager` `install_bundle` action). For development, install from the local directory; for normal use, install the npm package.

Version `1.0.3` targets DSH `0.4.0-rc.1`; its supported range is declared in `package.json` under `engines.dsh`. Release `1.0.2` remains available for DSH `0.3.0-rc.4` and `0.3.0-rc.5`.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| Ctrl+F | Open search / return focus to the query input |
| Enter | Next occurrence; wraps from last to first |
| Shift+Enter | Previous occurrence; wraps from first to last |
| Ctrl+Alt+J | Close the right sidebar |
| Esc in the search input | Clear the query |

Ctrl+F and Ctrl+Alt+J are registered through the standard DSH shortcut registry and are also handled by a late, unhandled-event fallback for plain Web windows where the native shortcut bridge is unavailable. Both commands appear in DSH's shortcut settings, where their bindings can be changed.

## How it works

- **`index.js` — Host half.** Registers two read-only GET routes: `/api/chat-findbar.dialogue` returns the compact visible dialogue, and `/api/chat-findbar.search` is an optional occurrence-level search endpoint for tests and other callers. For a live session the log is read once into an in-memory visible-message cache, then only newly appended events are consumed. A persisted cold session is read with `ctx.sessionQuery.readSession`. Neither `filterEvents` nor a full-text index is used.
- **`client.js` — Client half.** Registers the header button in `conversation.session.header.utilities`, a tab through `ctx.sidebarRightTabs`, and the `sidebar.right.pane.tab` / `sidebar.right.pane.tab.title` slots. The panel fetches the dialogue once, then all querying, counting, cycling and highlighting runs locally. New events from the subscribed session window are merged into the corpus by `seq`.
- **Jumping.** A jump calls `binding.session.loadThrough(seq)`, waits up to 1.2 seconds for the required Chat row, finds the occurrence in that row, and scrolls every containing scrollport from a nested process group up to the main transcript so the occurrence sits about three lines below the top. DSH can keep several DOM elements with the same `data-chat-node-key` (a short folded copy and the real answer); the locator chooses the visible copy that actually contains the query.
- **Highlighting** uses the CSS Custom Highlight API and does not rewrite React markup: `dsh-chat-findbar` marks every rendered occurrence.
- All registrations live in `ctx.effect`; unloading the plugin removes slots, subscriptions, timers and the keyboard listener.

## Token use

The plugin does **not** call a model, register agent tools, add a system prompt, or write search results into the session log. Search is local and costs **zero extra model tokens**. It uses local CPU and memory for the cached visible dialogue, and stores at most 300 rendered occurrences in the result list.

## Differences from the upstream plugin

| | Upstream `dsh-content-search` | This fork `dsh-chat-findbar` |
|---|---|---|
| Interface languages | Chinese and English | English by default, Russian for the `ru` DSH locale |
| Opening the panel | Header button | Ctrl+F and a header button |
| Moving through results | Manual result selection | Enter / Shift+Enter across all occurrences, wrapping |
| Result unit | One result per message with a short expandable snippet | One result per occurrence with the complete sentence |
| Search corpus | All semantic events, including reasoning, tools, results and context | Only visible user text and final assistant text blocks |
| Full-history search | `filterEvents` over the log per query | Loads the visible corpus once, then searches locally; the Host cache is incremental |
| Jump target | Approximately the message row | The exact occurrence, about three lines below the top |
| Result-list and chat scrolling | Independent manual selection | Active result moves to the top; the chat scrolls the same occurrence |
| Highlight | Temporary whole-row highlight | Matching text only, one yellow color |
| DOM copies | Could select a folded summary copy of a row | Chooses the visible copy that contains the query and scrolls all containing scrollports |
| Closing the right sidebar | Not provided | Ctrl+Alt+J closes the right sidebar |
| Result cap | 300 hits | 300 rendered occurrences; the total is still exact |

There is no affiliation with the upstream author or with DeepSeek.

## Limitations

- Search is literal: no regular expressions, fuzzy matching or stemming. It is case-insensitive, and whitespace runs in a query match whitespace runs in the text.
- The result list holds the first 300 occurrences. The counter remains exact for larger result sets, but Enter navigation only visits those 300.
- The first panel open reads the live session log in the Host, so a very large history can make the first load a little slower. Later queries use the local corpus and the Host only consumes newly appended events.
- Highlighting covers rendered text only; content inside collapsed sections is not painted until that section is expanded.
- Exact landing relies on Chat's `data-chat-*` attributes. If a message still cannot be rendered, the plugin reports that instead of pretending the jump succeeded.

## Development and tests

The logic is covered by dependency-free Node tests. Use the Node distribution shipped with DSH (Node >= 24.2):

```sh
node tests/host.test.mjs
node tests/client-logic.test.mjs
```

They cover visible-text extraction, reasoning exclusion, incremental live caching, cold-session reads, occurrence counting and paging, literal queries with whitespace and punctuation, sentence windows, the 300-result cap, duplicate DOM-row selection, English/Russian dictionary registration, and shortcut defaults.

A live navigation pass on the word `поиск` exercised 18 consecutive Enter jumps in the real chat: every jump found the target range and moved the transcript; a zero-delta jump would have meant the Chat row copy was selected incorrectly.

## License and provenance

MIT. Based on [`dsh-content-search`](https://github.com/appthin/dsh-content-search) by appthin (MIT, copyright the dsh-content-search contributors). The original license and attribution are preserved in [LICENSE](LICENSE). Modifications for `dsh-chat-findbar` are copyright 2026 Maximalist1x.

For release and marketplace submission steps, see [PUBLISHING.md](PUBLISHING.md).
