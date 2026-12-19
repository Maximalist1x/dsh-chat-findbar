/**
 * Chat Findbar — browser half of the `dsh-chat-findbar` bundle.
 *
 * Three pieces, each on a supported extension point:
 * - a search button in the conversation header's right-aligned utilities;
 * - a right-sidebar page tab (`chatFindbar`) whose body is the search panel,
 *   opened through `ctx.sidebarRight.openTab`. Its type is registered through
 *   `ctx.inject(['sidebarRightTabs'], …)` because that registry is provided by
 *   the right sidebar package and may apply after this bundle;
 * - a locator that pages the session history back to a hit's `seq`
 *   (`ISession.loadThrough`) and then scrolls the rendered Chat row that owns
 *   the hit's `seq` / `anchorSeq`.
 *
 * The panel asks the Host for the visible-dialogue corpus once, then searches
 * it locally on every keystroke. Live events from the subscribed session
 * window are merged into that corpus by `seq`. The Host cache is incremental:
 * a first read fills it and later reads consume only appended events. Nothing
 * is scraped from another plugin's DOM to build either scope; only the final
 * reveal reads the rendered rows' documented anchors.
 *
 * No JSX, no imports beyond the browser module table's React: this is a static
 * bundle client module loaded by `window.__ModuleLoader__`.
 */

window.__ModuleLoader__.load({
  id: 'dsh-chat-findbar',
  factory(require) {
    'use strict'

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef, useCallback } = React

    /** This plugin's copy namespace. */
    const NS = 'chat-findbar'
    /** The tab type's implementation identity; also the key its body registers under. */
    const PANEL_ID = 'dsh-chat-findbar/panel'
    /** The page tab kind the button opens. */
    const PANEL_KIND = 'chatFindbar'
    /** Where this package's own header entry sits among the header utilities. */
    const HEADER_ORDER = 16
    /** CSS Custom Highlight names (mutation-free reveal/highlight). */
    const QUERY_HIGHLIGHT = 'dsh-chat-findbar'
    /** Most occurrences kept in the rendered result list (the total stays exact). */
    const MAX_RESULTS = 300
    /**
     * The Host sends the complete visible dialogue once; every later search
     * runs locally over that small corpus, so typing never waits for a round
     * trip on each character.
     */
    const DIALOGUE_ROUTE = 'api/chat-findbar.dialogue'
    /** One corpus request's deadline, so a silent Host shows a message. */
    const DIALOGUE_TIMEOUT_MS = 15000
    /** Cached visible-dialogue corpora make subsequent panel opens instant. */
    const dialogueCache = new Map()
    /** Most keyword ranges painted across the conversation at once. */
    const MAX_HIGHLIGHT_RANGES = 1200
    /**
     * The keyword mark is yellow on purpose: the theme token set carries no
     * yellow alias, and a yellow keyword mark is what the request asked for.
     */
    /** Every rendered hit is marked with the same yellow accent. */
    const KEYWORD_BG = 'rgba(255, 221, 0, 0.58)'

    /**
     * English is the default for every non-Russian interface locale. Russian
     * is selected only when DSH itself is using the `ru` locale.
     */
    const EN = {
      openSearch: 'Search chat (Ctrl+F)',
      panelTitle: 'Search chat',
      placeholder: 'Find in this conversation…',
      clear: 'Clear',
      noResults: 'No matches',
      hint: 'Type a query. Enter — next match, Shift+Enter — previous. Ctrl+Alt+J — close the right sidebar.',
      loadingOlder: 'Loading older messages…',
      loadOlder: 'Load more',
      located: 'Jumped to the match',
      notRendered: 'History is loaded to this position, but the message is not rendered right now. Try again.',
      sessionNotReady: 'The session is not ready yet. Retrying…',
      retry: 'Retry',
      roleUser: 'You',
      roleAssistant: 'Assistant',
      roleTool: 'Tool',
      roleDeveloper: 'Context',
      roleOther: 'Event',
      scopeLoaded: 'Loaded window',
      scopeAll: 'Whole conversation',
      readingHistory: 'Loading the visible conversation…',
      reload: 'Search again',
      loadedHint: 'Searches only messages already loaded in the chat window.',
      historyHint: 'Searches the complete visible conversation; the chat window is not changed.',
      historyFailed: 'Could not search the whole conversation',
      limited: 'Showing the first 300 matches; the counter includes every match.',
      commandOpen: 'Open search for the current chat',
      commandCloseSidebar: 'Close the right sidebar',
      previousMatch: 'Previous match (Shift+Enter)',
      nextMatch: 'Next match (Enter)',
      countLabel: 'Matches',
      countSeparator: 'of',
      secondsSuffix: 's',
      sidebarUnavailable: 'The right sidebar is not available in this window',
      requestTimeout: 'The conversation request timed out',
    }

    const RU = {
      openSearch: 'Поиск по чату (Ctrl+F)',
      panelTitle: 'Поиск по чату',
      placeholder: 'Что найти в переписке…',
      clear: 'Очистить',
      noResults: 'Совпадений нет',
      hint: 'Введите текст. Enter — следующее совпадение, Shift+Enter — предыдущее. Ctrl+Alt+J — закрыть правую колонку.',
      loadingOlder: 'Загружаю более ранние сообщения…',
      loadOlder: 'Загрузить ещё',
      located: 'Перешли к совпадению',
      notRendered: 'История загружена до этой позиции, но сообщение сейчас не отрисовано. Попробуйте ещё раз.',
      sessionNotReady: 'Сессия ещё не готова. Повторяю…',
      retry: 'Повторить',
      roleUser: 'Вы',
      roleAssistant: 'Ассистент',
      roleTool: 'Инструмент',
      roleDeveloper: 'Контекст',
      roleOther: 'Событие',
      scopeLoaded: 'В окне чата',
      scopeAll: 'Вся переписка',
      readingHistory: 'Загружаю видимую переписку…',
      reload: 'Повторить поиск',
      loadedHint: 'Поиск только по сообщениям, которые уже загружены в окно чата.',
      historyHint: 'Поиск идёт по полному журналу сессии и не меняет окно чата.',
      historyFailed: 'Не удалось выполнить поиск по всей переписке',
      limited: 'Показаны первые 300 совпадений; счётчик считает все.',
      commandOpen: 'Открыть поиск по текущему чату',
      commandCloseSidebar: 'Закрыть правую колонку',
      previousMatch: 'Предыдущее совпадение (Shift+Enter)',
      nextMatch: 'Следующее совпадение (Enter)',
      countLabel: 'Совпадений',
      countSeparator: 'из',
      secondsSuffix: 'с',
      sidebarUnavailable: 'Правая боковая панель недоступна в этом окне',
      requestTimeout: 'Загрузка переписки не ответила вовремя',
    }

    const CSS = `
.drf-header-slot{display:inline-flex;align-items:center}
.drf-icon-button{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.drf-icon-button:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.drf-icon-button[data-open="true"]{background:var(--dsw-alias-button-ghost-active-fill);color:var(--dsw-alias-label-primary)}
.drf-icon-button[data-error="true"]{color:var(--dsw-alias-label-primary)}
.drf-error-mark{position:absolute;margin:-14px 0 0 14px;font-size:10px;font-weight:700;line-height:1}
.drf-header-slot{position:relative;display:inline-flex;align-items:center}

.drf-root{display:flex;flex-direction:column;height:100%;min-width:0;min-height:0;padding:10px 10px 8px;gap:8px;box-sizing:border-box;color:var(--dsw-alias-label-primary);font-size:13px}
.drf-searchbox{display:flex;align-items:center;gap:6px;height:30px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary)}
.drf-searchbox:focus-within{border-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color);color:var(--dsw-alias-label-secondary)}
.drf-input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--dsw-alias-label-primary);font-size:13px;font-family:inherit}
.drf-input::placeholder{color:var(--dsw-alias-label-caption)}
.drf-clear{border:0;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;font-size:15px;line-height:1;padding:0 2px}
.drf-clear:hover{color:var(--dsw-alias-label-primary)}
.drf-count{white-space:nowrap;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.drf-nav{display:inline-flex;align-items:center;gap:1px;margin-left:2px}
.drf-nav-button{display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;font:inherit;font-size:14px;line-height:1;width:20px;height:22px;padding:0}
.drf-nav-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.drf-nav-button:disabled{opacity:.35;cursor:default}
.drf-meta{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px 8px;min-width:0;min-height:16px;color:var(--dsw-alias-label-caption);font-size:11px;line-height:16px}
.drf-meta-status{min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}
.drf-results{flex:1;min-width:0;min-height:0;overflow-x:hidden;overflow-y:auto;display:flex;flex-direction:column;gap:2px}
.drf-hit{position:relative;display:flex;flex-direction:column;gap:3px;width:100%;max-width:100%;min-width:0;box-sizing:border-box;text-align:left;padding:6px 8px;border:0;border-radius:6px;background:transparent;color:inherit;cursor:pointer;font:inherit}
.drf-hit:hover{background:var(--dsw-alias-interactive-bg-hover)}
.drf-hit[data-active="true"]{background:var(--dsw-alias-interactive-bg-active)}
.drf-hit-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0;color:var(--dsw-alias-label-caption);font-size:11px;line-height:16px}
.drf-badge{padding:0 5px;border-radius:4px;background:var(--dsw-alias-bg-multi-select);color:var(--dsw-alias-label-secondary)}
.drf-snippet{display:block;max-width:100%;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;word-break:break-word;white-space:pre-wrap;cursor:text;-webkit-user-select:text;user-select:text}
.drf-snippet mark{background:${KEYWORD_BG};color:inherit;border-radius:2px}
.drf-empty{padding:12px 4px;text-align:center;color:var(--dsw-alias-label-caption);font-size:12px;line-height:18px}
.drf-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px 8px;min-width:0}
.drf-action{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:6px;padding:3px 8px;font-size:12px;cursor:pointer;font-family:inherit}
.drf-action:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.drf-action:disabled{opacity:.5;cursor:default}
.drf-scope{display:flex;flex-wrap:wrap;gap:4px;min-width:0}
.drf-scope-button{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:6px;padding:2px 7px;font-size:11px;line-height:15px;cursor:pointer;font-family:inherit}
.drf-scope-button[data-on="true"]{background:var(--dsw-alias-button-ghost-active-fill);border-color:transparent;color:var(--dsw-alias-label-primary)}
.drf-scope-button:disabled{opacity:.5;cursor:default}
.drf-scope-note{min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-caption);font-size:11px;line-height:15px}
::highlight(dsh-chat-findbar){background-color:${KEYWORD_BG};color:inherit}
`

    /** Join only the final visible text blocks of a message. */
    function visibleTextBlocks(content) {
      if (!Array.isArray(content)) return ''
      const parts = []
      for (let i = 0; i < content.length; i += 1) {
        const block = content[i]
        if (block && block.type === 'text' && typeof block.text === 'string' && block.text.trim().length > 0) {
          parts.push(block.text)
        }
      }
      return parts.join('\n')
    }

    /**
     * Visible dialogue text of one session event. Only user messages and the
     * final text blocks of assistant messages take part; reasoning, tool calls,
     * tool results, developer/system context and streamed attempts do not.
     * @param event - a SessionEvent.
     * @returns the text to index, or ''.
     */
    function visibleChatText(event) {
      if (!event || typeof event !== 'object') return ''
      const data = event.data && typeof event.data === 'object' ? event.data : undefined
      if (data === undefined) return ''
      if (event.type === 'user/message') {
        return visibleTextBlocks(data.content) || visibleTextBlocks(data.message && data.message.content)
      }
      if (event.type === 'assistant/message') {
        const message = data.message
        return visibleTextBlocks(message && message.content)
      }
      return ''
    }

    const SENTENCE_END = new Set(['.', '!', '?', '…'])
    const SENTENCE_CLOSERS = new Set(['"', "'", '»', '”', '’', ')', ']'])

    /**
     * Return the complete sentence around one occurrence. Paragraph breaks
     * bound it as well, so a message without punctuation never yields the
     * entire message. The match offset is re-based to the sentence text.
     * @param text - full visible message text.
     * @param index - absolute occurrence offset.
     * @param matchLength - matched text length.
     * @returns sentence text and the match offset inside it.
     */
    function sentenceWindow(text, index, matchLength) {
      if (typeof text !== 'string' || text.length === 0) return { text: '', index: 0 }
      const at = Math.max(0, Math.min(index, text.length))
      let start = 0
      for (let i = at - 1; i >= 0; i -= 1) {
        if (text[i] === '\n') {
          if (i > 0 && text[i - 1] === '\n') { start = i + 1; break }
          if (i + 1 < text.length && text[i + 1] === '\n') { start = i + 2; break }
        }
        if (!SENTENCE_END.has(text[i])) continue
        let cut = i + 1
        while (cut < at && SENTENCE_CLOSERS.has(text[cut])) cut += 1
        if (cut === at || /\s/.test(text[cut] || '')) { start = cut; break }
      }
      while (start < at && /\s/.test(text[start])) start += 1

      let end = text.length
      for (let i = at + matchLength; i < text.length; i += 1) {
        if (text[i] === '\n' && text[i + 1] === '\n') { end = i; break }
        if (!SENTENCE_END.has(text[i])) continue
        let cut = i + 1
        while (cut < text.length && SENTENCE_CLOSERS.has(text[cut])) cut += 1
        if (cut === text.length || /\s/.test(text[cut])) { end = cut; break }
      }
      while (end > at + matchLength && /\s/.test(text[end - 1])) end -= 1
      return { text: text.slice(start, end), index: at - start }
    }

    /** Split one hit's sentence around the already-known match for rendering. */
    function snippetParts(hit, query) {
      const text = typeof hit.text === 'string' ? hit.text : ''
      const needle = typeof query === 'string' ? query.trim() : ''
      const at = typeof hit.index === 'number' ? hit.index : -1
      const matchLength = typeof hit.matchLength === 'number' && hit.matchLength > 0
        ? hit.matchLength
        : needle.length
      if (text.length === 0) return { prefix: '', match: '', suffix: '' }
      if (at < 0 || needle.length === 0) return { prefix: text, match: '', suffix: '' }
      return {
        prefix: text.slice(0, at),
        match: text.slice(at, at + matchLength),
        suffix: text.slice(at + matchLength),
      }
    }

    /**
     * Escape one literal token for use inside a regular expression.
     * @param value - literal text.
     * @returns the escaped text.
     */
    function escapeRegExp(value) {
      return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }

    /** Compile one literal query once and reuse it across every message and text node. */
    function compilePattern(query) {
      const tokens = String(query || '').trim().split(/\s+/).filter(Boolean)
      if (tokens.length === 0) return undefined
      try {
        return new RegExp(tokens.map(escapeRegExp).join('\\s+'), 'giu')
      } catch (error) { return undefined }
    }

    /** Run a compiled matcher across one string, resetting its cursor each time. */
    function scanMatches(text, pattern) {
      if (!pattern || typeof text !== 'string' || text.length === 0) return []
      const found = []
      pattern.lastIndex = 0
      let match
      while ((match = pattern.exec(text)) !== null) {
        if (match[0].length === 0) { pattern.lastIndex += 1; continue }
        found.push({ index: match.index, length: match[0].length })
      }
      return found
    }

    /**
     * Find every literal occurrence, treating any run of whitespace in the
     * query as a run of whitespace in the text.
     */
    function findMatches(text, query) {
      const pattern = compilePattern(query)
      return pattern === undefined ? [] : scanMatches(text, pattern)
    }

    /**
     * Fetch the complete visible dialogue of one session from the Host.
     *
     * This is one small read per panel open (and on "Search again"), not a
     * request per query. Everything typed afterwards is searched locally.
     * @param sessionId - the Session whose dialogue is requested.
     * @param signal - aborts the request.
     * @param lang - Host error language (`ru` or `en`).
     * @param timeoutMessage - already-localized timeout message.
     * @returns one document per visible user/assistant message.
     */
    async function requestDialogue(sessionId, signal, lang, timeoutMessage) {
      const url = `${DIALOGUE_ROUTE}?sessionId=${encodeURIComponent(String(sessionId))}&lang=${encodeURIComponent(lang)}`
      const response = await withTimeout(
        fetch(url, { signal, headers: { accept: 'application/json' } }),
        DIALOGUE_TIMEOUT_MS,
        () => new Error(timeoutMessage),
      )
      let body
      try { body = await response.json() } catch (error) { body = undefined }
      if (!response.ok) {
        const message = body !== undefined && body !== null && typeof body.error === 'string'
          ? body.error
          : `HTTP ${String(response.status)}`
        throw new Error(message)
      }
      const rows = body !== undefined && body !== null && Array.isArray(body.messages) ? body.messages : []
      const messages = []
      for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index]
        if (!row || typeof row !== 'object' || typeof row.seq !== 'number' || typeof row.text !== 'string') continue
        if (row.text.length === 0) continue
        messages.push({
          seq: row.seq,
          type: typeof row.type === 'string' ? row.type : '',
          role: row.role === 'assistant' ? 'assistant' : 'user',
          turn: typeof row.turn === 'number' ? row.turn : undefined,
          text: row.text,
        })
      }
      return messages
    }

    /**
     * Race one promise against a deadline so a silent host can never leave the
     * panel waiting forever.
     * @param promise - the call to bound.
     * @param ms - the deadline in milliseconds.
     * @param makeError - builds the error a timeout rejects with.
     * @returns the call's value, or a rejection.
     */
    function withTimeout(promise, ms, makeError) {
      return new Promise((resolve, reject) => {
        let settled = false
        const timer = window.setTimeout(() => {
          if (settled) return
          settled = true
          reject(makeError())
        }, ms)
        Promise.resolve(promise).then(
          value => {
            if (settled) return
            settled = true
            window.clearTimeout(timer)
            resolve(value)
          },
          error => {
            if (settled) return
            settled = true
            window.clearTimeout(timer)
            reject(error)
          },
        )
      })
    }

    /**
     * The coarse role a doc is shown as.
     * @param type - the event type.
     * @returns one of user/assistant/tool/developer/other.
     */
    function roleOf(type) {
      if (type === 'user/message') return 'user'
      if (type === 'assistant/message' || type === 'assistant/live-chunk') return 'assistant'
      if (type === 'tool/call' || type === 'tool/result') return 'tool'
      if (type === 'developer/message') return 'developer'
      return 'other'
    }

    /**
     * Build the chronological search index from the session event window.
     * @param entries - SessionEventLikeEntry rows in window order.
     * @returns one doc per searchable event.
     */
    function buildDocuments(entries) {
      const docs = []
      let turn = 0
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i]
        if (!entry || entry.type !== 'event') continue
        const event = entry && entry.event
        if (!event) continue
        const data = event.data && typeof event.data === 'object' ? event.data : {}
        if (typeof data.turn === 'number') turn = data.turn
        const text = visibleChatText(event)
        if (!text || text.trim().length === 0) continue
        docs.push({
          seq: event.seq,
          turn,
          type: event.type,
          role: roleOf(event.type),
          text,
        })
      }
      return docs
    }

    /**
     * Find every occurrence of one query in the loaded-window index.
     *
     * Each hit is one occurrence, not one message: Enter can therefore visit
     * the second, third and later occurrence inside the same message exactly
     * like a text editor's Find bar. `total` keeps counting after the list cap.
     * @param docs - the built index.
     * @param query - the raw query.
     * @returns hits, the exact total, and whether the list hit the cap.
     */
    function searchDocuments(docs, query) {
      const hits = []
      let total = 0
      const pattern = compilePattern(query)
      if (pattern === undefined) return { hits, total, truncated: false }
      for (let i = 0; i < docs.length; i += 1) {
        const doc = docs[i]
        const found = scanMatches(doc.text, pattern)
        if (found.length === 0) continue
        total += found.length
        for (let j = 0; j < found.length; j += 1) {
          if (hits.length >= MAX_RESULTS) continue
          const occurrence = found[j]
          const sentence = sentenceWindow(doc.text, occurrence.index, occurrence.length)
          hits.push({
            key: `${doc.seq}:${occurrence.index}`,
            seq: doc.seq,
            turn: doc.turn,
            type: doc.type,
            role: doc.role,
            ordinal: j,
            text: sentence.text,
            index: sentence.index,
            matchLength: occurrence.length,
          })
        }
      }
      return { hits, total, truncated: total > hits.length }
    }

    /**
     * Whether the user currently has text selected, so a click that finishes a
     * drag-to-select must not navigate.
     * @returns true when a non-empty selection exists.
     */
    function hasSelection() {
      try {
        const selection = window.getSelection === undefined ? null : window.getSelection()
        if (selection === null || selection === undefined) return false
        if (typeof selection.isCollapsed === 'boolean' && selection.isCollapsed) return false
        return String(selection.toString()).length > 0
      } catch (error) {
        return false
      }
    }

    /**
     * The rendered row key that anchors a hit's sequence.
     * @param snapshot - the current ChatSnapshot, when the Chat hook is present.
     * @param hit - the selected hit.
     * @returns the node key to look for, or undefined.
     */
    function pickAnchorKey(snapshot, hit) {
      if (!snapshot || !snapshot.nodes || typeof snapshot.nodes.values !== 'function') return undefined
      let nodes
      try { nodes = snapshot.nodes.values() } catch (error) { return undefined }
      if (!nodes || nodes.length === 0) return undefined
      let best
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i]
        if (!node || typeof node.anchorSeq !== 'number') continue
        if (node.anchorSeq <= hit.seq && (best === undefined || node.anchorSeq > best.seq)) {
          best = { seq: node.anchorSeq, key: node.key }
        }
      }
      if (best !== undefined) return best.key
      if (typeof hit.turn === 'number' && snapshot.navigation && typeof snapshot.navigation.items === 'function') {
        try {
          const items = snapshot.navigation.items()
          for (let i = 0; i < items.length; i += 1) {
            if (items[i].turn === hit.turn) return items[i].anchorKey
          }
        } catch (error) { /* fall through to the first node */ }
      }
      return nodes[0].key
    }

    /**
     * Choose the most specific rendered copy of a Chat row. The same node key
     * can occur on several nested or summary elements (for example a folded
     * process copy and the actual long answer). Prefer the visible copy that
     * contains the query, then the smallest one, so scroll math runs on the
     * element whose text actually holds the match.
     */
    function chooseRenderedRow(candidates, query) {
      const unique = Array.from(new Set(candidates))
      if (unique.length === 0) return null
      let pool = unique
      try {
        const visible = unique.filter(row => typeof row.getClientRects === 'function' && row.getClientRects().length > 0)
        if (visible.length > 0) pool = visible
      } catch (error) { /* use all candidates */ }
      const pattern = query ? compilePattern(query) : undefined
      if (pattern !== undefined) {
        const mentioning = pool.filter(row => scanMatches(row.textContent || '', pattern).length > 0)
        if (mentioning.length > 0) pool = mentioning
      }
      pool.sort((a, b) => String(a.textContent || '').length - String(b.textContent || '').length)
      return pool[0]
    }

    /**
     * Find the rendered Chat row for a node key, falling back to the turn.
     * @param key - the anchor/node key to match exactly.
     * @param turn - the hit's turn number, used when the key is absent.
     * @param query - current query, used to pick the copy that contains the text.
     * @returns the row element, or null.
     */
    function findRow(key, turn, query) {
      let rows
      try { rows = document.querySelectorAll('[data-chat-flow] [data-chat-node-key]') } catch (error) { return null }
      if (rows.length === 0) return null
      if (typeof key === 'string' && key.length > 0) {
        const exact = []
        for (let i = 0; i < rows.length; i += 1) {
          const row = rows[i]
          if (row.getAttribute('data-chat-node-key') === key
            || row.getAttribute('data-chat-anchor-key') === key) exact.push(row)
        }
        if (exact.length > 0) return chooseRenderedRow(exact, query)
        const prefixes = []
        for (let i = 0; i < rows.length; i += 1) {
          const row = rows[i]
          const own = row.getAttribute('data-chat-node-key')
          if (typeof own === 'string' && own.length > 0 && (own.indexOf(key) === 0 || key.indexOf(own) === 0)) prefixes.push(row)
        }
        if (prefixes.length > 0) return chooseRenderedRow(prefixes, query)
      }
      if (typeof turn === 'number') {
        const same = []
        let previous
        for (let i = 0; i < rows.length; i += 1) {
          const value = Number(rows[i].getAttribute('data-chat-turn'))
          if (!Number.isFinite(value)) continue
          if (value === turn) same.push(rows[i])
          if (value < turn && (previous === undefined || value > previous.value)) previous = { value, row: rows[i] }
        }
        if (same.length > 0) return chooseRenderedRow(same, query)
        if (previous !== undefined) return chooseRenderedRow([previous.row], query)
      }
      return chooseRenderedRow(Array.from(rows), query)
    }

    /** Every vertically scrollable ancestor, from nearest to outermost. */
    function scrollableAncestors(element) {
      const scrollers = []
      let node = element
      while (node && node !== document.body) {
        if (node.nodeType === 1) {
          const overflowY = window.getComputedStyle(node).overflowY
          if ((overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay')
            && node.scrollHeight > node.clientHeight + 1) {
            scrollers.push(node)
          }
        }
        node = node.parentElement
      }
      return scrollers
    }

    /**
     * Rough height of three text lines above the target. Prefer the actual line
     * box of the match; fall back to computed style and then to 24px lines.
     */
    function threeLineOffset(range, anchor) {
      try {
        const rects = range && typeof range.getClientRects === 'function' ? range.getClientRects() : undefined
        if (rects && rects.length > 0 && rects[0].height > 0) return rects[0].height * 3
      } catch (error) { /* use style fallback */ }
      try {
        const style = window.getComputedStyle(anchor)
        const lineHeight = parseFloat(style.lineHeight)
        if (Number.isFinite(lineHeight) && lineHeight > 0) return lineHeight * 3
        const fontSize = parseFloat(style.fontSize)
        if (Number.isFinite(fontSize) && fontSize > 0) return fontSize * 1.5 * 3
      } catch (error) { /* fixed fallback */ }
      return 72
    }

    /**
     * Scroll the conversation so the focused occurrence (or its row, if the
     * text range is unavailable) sits below three lines of context at the top
     * of the chat viewport.
     * @param row - rendered Chat row containing the occurrence.
     * @param range - exact DOM range of the focused occurrence, when found.
     */
    function scrollRangeToTop(row, range) {
      let anchorElement = row
      try {
        const container = range && range.startContainer
        const element = container && (container.nodeType === 1 ? container : container.parentElement)
        if (element) anchorElement = element
      } catch (error) { /* fall back to the row */ }
      const scrollers = scrollableAncestors(anchorElement)
      const reserve = threeLineOffset(range, anchorElement)
      if (scrollers.length === 0) {
        let targetRect
        try { targetRect = range ? range.getBoundingClientRect() : row.getBoundingClientRect() } catch (error) {
          targetRect = row.getBoundingClientRect()
        }
        const top = window.scrollY + targetRect.top - reserve
        try { window.scrollTo({ top: Math.max(0, top), behavior: 'auto' }) } catch (error) { /* ignored */ }
        return
      }
      // Walk inner-to-outer. After scrolling a nested group we recompute the
      // range rectangle, then place the same fragment at the top of the main
      // transcript scrollport too. This is what keeps the chat moving even
      // when the nearest scrollable ancestor was a small process group.
      for (const scroller of scrollers) {
        if (!scroller.isConnected) continue
        let rect
        try { rect = range ? range.getBoundingClientRect() : row.getBoundingClientRect() } catch (error) {
          rect = row.getBoundingClientRect()
        }
        if (!rect || (rect.height === 0 && rect.width === 0)) rect = row.getBoundingClientRect()
        const scrollerRect = scroller.getBoundingClientRect()
        const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
        const top = Math.max(0, Math.min(
          scroller.scrollTop + rect.top - scrollerRect.top - reserve,
          max,
        ))
        try { scroller.scrollTo({ top, behavior: 'auto' }) } catch (error) { scroller.scrollTop = top }
      }
    }

    /** Put one result row at the top of the right-hand result list. */
    function scrollResultToTop(list, index) {
      if (!list) return
      let item
      try { item = list.querySelector(`[data-drf-hit="${index}"]`) } catch (error) { return }
      if (!item) return
      const listRect = list.getBoundingClientRect()
      const itemRect = item.getBoundingClientRect()
      const max = Math.max(0, list.scrollHeight - list.clientHeight)
      const top = Math.max(0, Math.min(list.scrollTop + itemRect.top - listRect.top - 2, max))
      try { list.scrollTo({ top, behavior: 'auto' }) } catch (error) { list.scrollTop = top }
    }

    /** The CSS Custom Highlight registry, when the browser has one. */
    function highlightRegistry() {
      const registry = window.CSS && window.CSS.highlights
      if (!registry || typeof window.Highlight !== 'function') return undefined
      return registry
    }

    /** Every conversation flow container currently rendered. */
    function flowRoots() {
      try { return document.querySelectorAll('[data-chat-flow]') } catch (error) { return [] }
    }

    /**
     * Every text-node range under one root that matches the query.
     * @param root - the subtree to scan.
     * @param query - the raw query.
     * @param limit - the most ranges to collect.
     * @param compiled - a matcher compiled once for this query.
     * @returns ranges, capped at the limit.
     */
    function queryRanges(root, query, limit, compiled) {
      const ranges = []
      const pattern = compiled || compilePattern(query)
      if (!root || pattern === undefined) return ranges
      const cap = limit > 0 ? limit : 200
      let walker
      try {
        walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      } catch (error) {
        return ranges
      }
      let node = walker.nextNode()
      while (node && ranges.length < cap) {
        const parent = node.parentElement
        const tag = parent && parent.tagName ? parent.tagName.toUpperCase() : ''
        const inReasoning = parent && typeof parent.closest === 'function'
          ? parent.closest('[data-variant="think"]') !== null
          : false
        if (!inReasoning && tag !== 'STYLE' && tag !== 'SCRIPT' && tag !== 'NOSCRIPT') {
          const text = node.nodeValue || ''
          const found = scanMatches(text, pattern)
          for (let i = 0; i < found.length && ranges.length < cap; i += 1) {
            const range = document.createRange()
            range.setStart(node, found[i].index)
            range.setEnd(node, found[i].index + found[i].length)
            ranges.push(range)
          }
        }
        node = walker.nextNode()
      }
      return ranges
    }

    /**
     * Mark every occurrence of the query across the rendered conversation, so
     * the keyword carries a yellow background in user messages and in answers
     * alike. Painting uses the CSS Custom Highlight registry and never edits
     * the rendered DOM.
     * @param query - the raw query; an empty query clears the mark.
     * @returns the number of marked ranges.
     */
    function paintQueryHighlight(query) {
      const registry = highlightRegistry()
      if (!registry) return 0
      const trimmed = (query || '').trim()
      try {
        if (!trimmed) { registry.delete(QUERY_HIGHLIGHT); return 0 }
        const pattern = compilePattern(trimmed)
        if (pattern === undefined) { registry.delete(QUERY_HIGHLIGHT); return 0 }
        const ranges = []
        const roots = flowRoots()
        for (const root of roots) {
          if (ranges.length >= MAX_HIGHLIGHT_RANGES) break
          const found = queryRanges(root, trimmed, MAX_HIGHLIGHT_RANGES - ranges.length, pattern)
          for (const range of found) ranges.push(range)
        }
        if (ranges.length === 0) { registry.delete(QUERY_HIGHLIGHT); return 0 }
        const highlight = new window.Highlight(...ranges)
        try { highlight.priority = 0 } catch (error) { /* older implementation */ }
        registry.set(QUERY_HIGHLIGHT, highlight)
        return ranges.length
      } catch (error) { return 0 }
    }

    /** Drop every highlight name owned by this plugin. */
    function clearHighlights() {
      const registry = highlightRegistry()
      if (!registry) return
      try {
        registry.delete(QUERY_HIGHLIGHT)
      } catch (error) { return }
    }

    /** Next frame after two paints. */
    function afterPaint() {
      return new Promise(resolve => {
        if (typeof window.requestAnimationFrame !== 'function') { resolve(); return }
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
      })
    }

    /** The magnifier glyph. */
    function Magnifier(props) {
      const size = props && props.size ? props.size : 15
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true',
      },
      h('circle', { cx: '7', cy: '7', r: '4.25', stroke: 'currentColor', strokeWidth: '1.5' }),
      h('path', { d: 'M10.2 10.2 13.6 13.6', stroke: 'currentColor', strokeWidth: '1.5', strokeLinecap: 'round' }))
    }

    /** ChatSnapshot identity selector. */
    function selectSnapshot(snapshot) { return snapshot }

    /**
     * Create the two components over one plugin context.
     * @param ctx - the client plugin context.
     * @returns the header button and the tab body.
     */
    function createComponents(ctx) {
      /**
       * The most recent failure to open the panel. It is kept outside React so
       * the registered header label can report it: a label thunk is re-read on
       * every projection of the slot tree, which makes the reason observable
       * without a browser console.
       */
      let openFailure = ''
      /** Native keyboard and the DOM fallback can observe the same chord. */
      let lastOpenAction = 0
      let lastCloseAction = 0

      /** One error's message, defensively. */
      function messageOf(error) {
        try {
          return error && error.message !== undefined ? String(error.message) : String(error)
        } catch (inner) { return 'unknown error' }
      }

      /** Read the current session's binding without throwing. */
      function readBinding(sessionId) {
        try { return ctx.sessions.binding(sessionId) } catch (error) { return undefined }
      }

      /**
       * Resolve one client service defensively: the context `get` first, then
       * the property the providing package reflects onto the context.
       * @param name - the service name.
       * @param from - the context to read from; defaults to this plugin's own.
       * @returns the service, or undefined when it is not loaded.
       */
      function readService(name, from) {
        const source = from === undefined ? ctx : from
        let service
        try {
          if (typeof source.get === 'function') service = source.get(name)
        } catch (error) { service = undefined }
        if (service === undefined || service === null) {
          try { service = source[name] } catch (error) { service = undefined }
        }
        return service
      }

      /** The sidebar navigation face, when the right sidebar is loaded. */
      function sidebarRight() {
        return readService('sidebarRight')
      }

      /**
       * The right sidebar's tab-type registry, when it is loaded.
       * @param from - the context to read from; defaults to this plugin's own.
       */
      function tabRegistry(from) {
        return readService('sidebarRightTabs', from)
      }

      /** One translated string with a static fallback. */
      function translate(props, key) {
        if (props && typeof props.t === 'function') {
          try {
            const value = props.t(key)
            if (typeof value === 'string' && value.length > 0) return value
          } catch (error) { /* fall through */ }
        }
        return EN[key] !== undefined ? EN[key] : (RU[key] !== undefined ? RU[key] : key)
      }

      /** Whether an element is actually exposed in the layout. */
      function elementVisible(element) {
        if (!element) return false
        try {
          return element.getClientRects().length > 0 && window.getComputedStyle(element).visibility !== 'hidden'
        } catch (error) { return false }
      }

      /** The visible header search button, if the conversation is on screen. */
      function currentSearchButton() {
        let buttons
        try { buttons = document.querySelectorAll('[data-drf-open-button]') } catch (error) { return undefined }
        for (let i = 0; i < buttons.length; i += 1) {
          if (elementVisible(buttons[i])) return buttons[i]
        }
        return buttons.length > 0 ? buttons[0] : undefined
      }

      /**
       * Focus (and select) the search field of one session after its sidebar
       * tab has mounted. The tab body exists only after the open call, hence
       * the bounded retry loop rather than one synchronous query.
       * @param sessionId - the Session whose field should receive focus.
       */
      function focusSearchInput(sessionId) {
        let attempts = 0
        const tick = () => {
          let roots
          try { roots = document.querySelectorAll('[data-drf-root]') } catch (error) { return }
          for (let i = 0; i < roots.length; i += 1) {
            const root = roots[i]
            if (root.getAttribute('data-drf-session-id') !== String(sessionId)) continue
            if (!elementVisible(root)) continue
            const input = root.querySelector('[data-drf-search-input]')
            if (input && typeof input.focus === 'function') {
              input.focus()
              if (typeof input.select === 'function') input.select()
              // The sidebar focuses its dock pane after the React commit. Keep
              // the search field focused during that short settle window, but
              // never steal focus from another editable control.
              const refocus = () => {
                if (!input.isConnected) return
                const active = document.activeElement
                if (active && active !== input) {
                  const tag = active.tagName ? active.tagName.toUpperCase() : ''
                  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable === true) return
                }
                try { input.focus() } catch (error) { /* removed while settling */ }
              }
              window.setTimeout(refocus, 60)
              window.setTimeout(refocus, 180)
              window.setTimeout(refocus, 380)
              return
            }
          }
          attempts += 1
          if (attempts < 40) window.setTimeout(tick, 25)
        }
        tick()
      }

      /** Open the find panel for the current conversation from Ctrl+F. */
      function openSearchFromShortcut() {
        const now = Date.now()
        if (now - lastOpenAction < 120) return
        const button = currentSearchButton()
        if (!button) return
        lastOpenAction = now
        button.click()
        const sessionId = button.getAttribute('data-drf-session-id')
        if (sessionId) focusSearchInput(sessionId)
      }

      /** Collapse the native right sidebar column, using its public controller. */
      function closeRightbar() {
        const sidebar = sidebarRight()
        if (!sidebar) return false
        try {
          if (typeof sidebar.isExpanded !== 'function' || sidebar.isExpanded() !== true) return false
          if (typeof sidebar.toggleExpanded !== 'function') return false
          sidebar.toggleExpanded()
          return true
        } catch (error) { return false }
      }

      /**
       * Ctrl+Alt+J closes the right sidebar column. Its controller is shared
       * by every tab provider, so the shortcut is not limited to the search
       * tab. The bottom workbench is deliberately left alone.
       */
      function closeRightSidebar() {
        const now = Date.now()
        if (now - lastCloseAction < 120) return
        lastCloseAction = now
        closeRightbar()
      }

      /** The conversation header's search button. */
      function SearchHeaderButton(props) {
        const t = key => translate(props, key)
        const sessionId = props && props.sessionId
        const [failure, setFailure] = useState('')
        const open = useMemo(() => {
          const sidebar = sidebarRight()
          if (!sidebar || typeof sidebar.tabsIn !== 'function' || sessionId === undefined) return false
          try {
            return sidebar.tabsIn(sessionId).some(tab => tab && tab.kind === PANEL_KIND)
          } catch (error) { return false }
        }, [sessionId])

        const openPanel = useCallback(() => {
          const sidebar = sidebarRight()
          if (!sidebar || typeof sidebar.openTab !== 'function') {
            const message = t('sidebarUnavailable')
            openFailure = message
            setFailure(message)
            console.warn(`chat-findbar: ${message}`)
            return
          }

          let tabs = -1
          try {
            tabs = sessionId !== undefined && typeof sidebar.tabsIn === 'function'
              ? sidebar.tabsIn(sessionId).length
              : -1
          } catch (error) { tabs = -2 }

          const failures = []
          try {
            sidebar.openTab(PANEL_KIND, sessionId === undefined ? undefined : { params: { sessionId } })
          } catch (error) {
            failures.push(messageOf(error))
            // The tab domain's own path needs no on-screen session surface, so
            // it still opens a tab whose session store is already adopted.
            if (sessionId !== undefined && typeof sidebar.openTabIn === 'function') {
              try {
                sidebar.openTabIn(sessionId, PANEL_KIND, { params: { sessionId } })
                failures.length = 0
              } catch (fallback) { failures.push(messageOf(fallback)) }
            }
          }

          // A restored layout can already hold this tab while the column itself
          // is collapsed; an opener that finds the tab placed changes nothing.
          // Focus and expand are what make the click visible again.
          if (sessionId !== undefined) {
            try {
              const mine = typeof sidebar.tabsIn === 'function'
                ? sidebar.tabsIn(sessionId).find(tab => tab && tab.kind === PANEL_KIND)
                : undefined
              if (mine !== undefined && mine.visible !== true && typeof sidebar.focus === 'function') sidebar.focus(mine.id)
              if (typeof sidebar.isExpanded === 'function' && sidebar.isExpanded() !== true
                && typeof sidebar.toggleExpanded === 'function') sidebar.toggleExpanded()
            } catch (error) { failures.push(messageOf(error)) }
          }

          if (failures.length === 0) {
            openFailure = ''
            setFailure('')
            if (sessionId !== undefined) focusSearchInput(sessionId)
            return
          }
          const trace = `session=${sessionId === undefined ? 'missing' : 'ok'} tabs=${tabs} :: ${failures.join(' | ')}`
          openFailure = trace
          setFailure(trace)
          console.error('chat-findbar: cannot open the search panel ·', trace)
        }, [sessionId, t])

        const title = failure === '' ? t('openSearch') : `chat-findbar · ${failure}`

        return h('span', { className: 'drf-header-slot' },
          h('style', null, CSS),
          h('button', {
            type: 'button',
            className: 'drf-icon-button',
            'data-drf-open-button': 'true',
            'data-drf-session-id': sessionId === undefined ? '' : String(sessionId),
            'data-open': open ? 'true' : 'false',
            'data-error': failure === '' ? 'false' : 'true',
            title,
            'aria-label': title,
            onClick: openPanel,
          }, h(Magnifier, { size: 15 }), failure === '' ? null : h('span', { className: 'drf-error-mark' }, '!'))
        )
      }

      /** The right sidebar's search panel. */
      function ContentSearchPanel(props) {
        const t = key => translate(props, key)
        const sessionId = props && props.sessionId
        const useChat = props && props.useChat
        const chat = useChat !== undefined ? useChat(selectSnapshot) : undefined
        const chatRef = useRef(undefined)
        chatRef.current = chat

        const [query, setQuery] = useState('')
        const [active, setActive] = useState(0)
        const [entries, setEntries] = useState([])
        const [hasMore, setHasMore] = useState(false)
        const [paging, setPaging] = useState(false)
        const [status, setStatus] = useState(undefined)
        const [attempt, setAttempt] = useState(0)
        const [scope, setScope] = useState('all')
        const [history, setHistory] = useState(undefined)
        const [historyRun, setHistoryRun] = useState(0)
        const [historyTick, setHistoryTick] = useState(0)
        const inputRef = useRef(null)
        const listRef = useRef(null)
        const locateToken = useRef(0)

        const binding = readBinding(sessionId)

        useEffect(() => {
          if (inputRef.current && typeof inputRef.current.focus === 'function') {
            inputRef.current.focus()
            if (typeof inputRef.current.select === 'function') inputRef.current.select()
          }
        }, [])

        useEffect(() => {
          if (binding !== undefined) return undefined
          const id = window.setTimeout(() => setAttempt(value => value + 1), 400)
          return () => window.clearTimeout(id)
        }, [binding, attempt])

        useEffect(() => {
          const current = readBinding(sessionId)
          const source = current && current.eventSource
          if (!source || typeof source.getSnapshot !== 'function') {
            setEntries([])
            setHasMore(false)
            return undefined
          }
          const sync = () => {
            try {
              const snapshot = source.getSnapshot()
              setEntries(Array.isArray(snapshot.entries) ? snapshot.entries : [])
              setHasMore(snapshot.hasMore === true)
            } catch (error) { /* a torn read settles on the next notification */ }
          }
          sync()
          let unsubscribe
          try { unsubscribe = source.subscribe(sync) } catch (error) { unsubscribe = undefined }
          return () => { if (typeof unsubscribe === 'function') unsubscribe() }
        }, [sessionId, attempt])

        // "Whole conversation" loads the compact visible-dialogue corpus once from
        // the Host. Query matching then happens locally, without a network
        // round trip on every character.
        useEffect(() => {
          if (sessionId === undefined) { setHistory(undefined); return undefined }
          const cached = historyRun === 0 ? dialogueCache.get(sessionId) : undefined
          const cachedReady = cached !== undefined && cached.status === 'ready' && Array.isArray(cached.items)
          if (cachedReady) setHistory(cached)
          const controller = new AbortController()
          const state = { cancelled: false }
          const publish = value => { if (!state.cancelled) setHistory(value) }
          const startedAt = Date.now()
          const run = async () => {
            if (!cachedReady) publish({ status: 'loading', startedAt, items: [] })
            try {
              const lang = ctx.locale.getLocale().active === 'ru' ? 'ru' : 'en'
              const items = await requestDialogue(sessionId, controller.signal, lang, t('requestTimeout'))
              if (state.cancelled) return
              const record = { status: 'ready', startedAt, time: Date.now(), items }
              dialogueCache.set(sessionId, record)
              publish(record)
            } catch (error) {
              if (state.cancelled) return
              console.warn('chat-findbar: the Host dialogue route failed', error)
              if (!cachedReady) publish({ status: 'error', startedAt, message: messageOf(error) })
            }
          }
          void run()
          return () => { state.cancelled = true; controller.abort() }
        }, [sessionId, attempt, historyRun])

        const historyLoading = history !== undefined && history.status === 'loading'
        useEffect(() => {
          if (!historyLoading) return undefined
          const id = window.setInterval(() => setHistoryTick(value => value + 1), 1000)
          return () => window.clearInterval(id)
        }, [historyLoading])

        const documents = useMemo(() => buildDocuments(entries), [entries])
        const archiveReady = history !== undefined && history.status === 'ready' && Array.isArray(history.items)
        const searchable = useMemo(() => {
          if (scope !== 'all') return documents
          if (!archiveReady) return []
          // Messages that arrived after the one-time Host fetch are already in
          // the subscribed loaded window. Merge them by seq, without duplicates.
          const bySeq = new Map()
          for (const item of history.items) bySeq.set(item.seq, item)
          let added = false
          for (const item of documents) {
            if (bySeq.has(item.seq)) continue
            bySeq.set(item.seq, item)
            added = true
          }
          return added ? Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq) : history.items
        }, [scope, documents, archiveReady, history])
        const local = useMemo(() => {
          if (query.trim().length === 0) return { hits: [], total: 0, truncated: false }
          return searchDocuments(searchable, query.trim())
        }, [searchable, query])
        const hits = local.hits
        const total = local.total
        const truncated = local.truncated

        useEffect(() => {
          setActive(-1)
          setStatus(undefined)
          locateToken.current += 1
        }, [query, scope])

        // Keep the yellow keyword mark in step with the query and with the
        // event window: typing, new turns and 「load older」 all repaint it.
        useEffect(() => {
          const id = window.setTimeout(() => { paintQueryHighlight(query) }, 130)
          return () => window.clearTimeout(id)
        }, [hits, query])

        useEffect(() => {
          scrollResultToTop(listRef.current, active < 0 ? 0 : active)
        }, [active, hits.length])

        const locate = useCallback(async hit => {
          const token = locateToken.current + 1
          locateToken.current = token
          setStatus({ kind: 'locating', seq: hit.seq })
          const current = readBinding(sessionId)
          const session = current && current.session
          if (session && typeof session.loadThrough === 'function') {
            try { await session.loadThrough(hit.seq) } catch (error) { /* locate may still land loaded rows */ }
          }
          let row
          const deadline = Date.now() + 1200
          while (row === null || row === undefined) {
            await afterPaint()
            if (token !== locateToken.current) return
            const key = pickAnchorKey(chatRef.current, hit)
            row = findRow(key, hit.turn, query)
            if (row) break
            if (Date.now() >= deadline) break
            await new Promise(resolve => window.setTimeout(resolve, 40))
            if (token !== locateToken.current) return
          }
          if (!row) {
            setStatus({ kind: 'notRendered', seq: hit.seq })
            return
          }
          const pattern = compilePattern(query)
          const ranges = queryRanges(row, query, 5000, pattern)
          const contentRanges = ranges.filter(range => {
            const parent = range.startContainer.parentElement
            return parent && typeof parent.closest === 'function'
              && parent.closest('[data-text-interaction-source]') !== null
          })
          const candidates = contentRanges.length > 0 ? contentRanges : ranges
          const ordinal = typeof hit.ordinal === 'number' ? hit.ordinal : 0
          const range = candidates.length > 0
            ? candidates[Math.min(Math.max(0, ordinal), candidates.length - 1)]
            : undefined
          paintQueryHighlight(query)
          scrollRangeToTop(row, range)
          setStatus({ kind: 'located', seq: hit.seq })
        }, [query, sessionId])

        useEffect(() => () => { clearHighlights() }, [])

        const loadOlder = useCallback(async () => {
          const current = readBinding(sessionId)
          const session = current && current.session
          if (!session || typeof session.loadOlder !== 'function') return
          setPaging(true)
          try { await session.loadOlder() } catch (error) { /* the window reports its own failure */ }
          setPaging(false)
        }, [sessionId])

        /**
         * Move by one occurrence in conversation order and wrap around at
         * either edge. A negative `active` means no Enter-jump happened yet;
         * the first forward press opens occurrence zero, so the visual
         * preselection does not skip the first match.
         */
        const stepMatch = direction => {
          if (hits.length === 0) return
          if (scope === 'all' && !archiveReady) return
          const next = active < 0
            ? (direction < 0 ? hits.length - 1 : 0)
            : (active + direction + hits.length) % hits.length
          setActive(next)
          scrollResultToTop(listRef.current, next)
          void locate(hits[next])
        }

        const onKeyDown = event => {
          if (event.isComposing || event.keyCode === 229) return
          if (event.key === 'Enter' && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault()
            stepMatch(event.shiftKey ? -1 : 1)
            return
          }
          if (event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault()
            setQuery('')
          }
        }

        const roleLabel = role => {
          if (role === 'user') return t('roleUser')
          if (role === 'assistant') return t('roleAssistant')
          if (role === 'tool') return t('roleTool')
          if (role === 'developer') return t('roleDeveloper')
          return t('roleOther')
        }

        const statusText = status === undefined
          ? undefined
          : status.kind === 'located'
            ? t('located')
            : status.kind === 'notRendered'
              ? t('notRendered')
              : status.kind === 'locating'
                ? '…'
                : undefined

        const historyStatus = history === undefined ? 'idle' : history.status
        const historyElapsed = history !== undefined && typeof history.startedAt === 'number'
          ? Math.max(0, Math.round((Date.now() - history.startedAt) / 1000))
          : 0
        const historyMessage = history !== undefined && typeof history.message === 'string' ? history.message : ''
        const scopeNote = scope !== 'all'
          ? t('loadedHint')
          : historyStatus === 'ready'
            ? t('historyHint')
            : historyStatus === 'loading'
              ? `${t('readingHistory')} ${String(historyElapsed)} ${t('secondsSuffix')}`
              : historyStatus === 'error'
                ? `${t('historyFailed')}: ${historyMessage}`
                : undefined
        const countLoading = query.trim().length > 0 && scope === 'all'
          && (historyStatus === 'idle' || historyStatus === 'loading')
        let countText = ''
        if (query.trim().length > 0) {
          if (countLoading) countText = '…'
          else if (total === 0) countText = `${t('countLabel')}: 0`
          else if (active >= 0 && hits.length > 0) countText = `${String(Math.min(active + 1, total))} ${t('countSeparator')} ${String(total)}`
          else countText = `${t('countLabel')}: ${String(total)}`
        }

        if (binding === undefined) {
          return h('div', { className: 'drf-root' },
            h('style', null, CSS),
            h('div', { className: 'drf-empty' }, t('sessionNotReady')),
            h('div', { className: 'drf-foot' },
              h('button', {
                type: 'button', className: 'drf-action', onClick: () => setAttempt(value => value + 1),
              }, t('retry'))))
        }

        const body = []
        if (query.trim().length === 0) {
          body.push(h('div', { key: 'hint', className: 'drf-empty' }, t('hint')))
        } else if (hits.length === 0) {
          body.push(h('div', { key: 'none', className: 'drf-empty' }, t('noResults')))
        } else {
          for (let i = 0; i < hits.length; i += 1) {
            const hit = hits[i]
            const parts = snippetParts(hit, query)
            // The row is a div, not a button: a button swallows text selection,
            // and the user must be able to select and copy a hit's text.
            body.push(h('div', {
              key: hit.key,
              className: 'drf-hit',
              role: 'button',
              tabIndex: 0,
              'data-drf-hit': String(i),
              'data-drf-seq': String(hit.seq),
              'data-active': i === (active < 0 ? 0 : active) ? 'true' : 'false',
              'aria-current': i === (active < 0 ? 0 : active) ? 'true' : undefined,
              onClick: event => {
                // A drag that selects text also ends in a click; jumping away
                // would lose the selection the user is trying to copy.
                if (hasSelection()) return
                setActive(i)
                scrollResultToTop(listRef.current, i)
                void locate(hit)
              },
              onKeyDown: event => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                setActive(i)
                scrollResultToTop(listRef.current, i)
                void locate(hit)
              },
            },
            h('span', { className: 'drf-hit-head' },
              h('span', { className: 'drf-badge' }, roleLabel(hit.role))),
            h('span', {
              className: 'drf-snippet',
            }, parts.prefix, h('mark', null, parts.match), parts.suffix)))
          }
        }

        return h('div', {
          className: 'drf-root',
          'data-drf-root': 'true',
          'data-drf-session-id': sessionId === undefined ? '' : String(sessionId),
          role: 'search',
          'aria-label': t('panelTitle'),
        },
          h('style', null, CSS),
          h('div', { className: 'drf-searchbox' },
            h(Magnifier, { size: 14 }),
            h('input', {
              ref: inputRef,
              className: 'drf-input',
              type: 'text',
              value: query,
              'data-drf-search-input': 'true',
              placeholder: t('placeholder'),
              'aria-label': t('placeholder'),
              onChange: event => setQuery(event.target.value),
              onKeyDown,
            }),
            query.trim().length > 0
              ? h('span', {
                className: 'drf-count',
                'data-drf-count': 'true',
                role: 'status',
                'aria-live': 'polite',
              }, countText)
              : null,
            query.trim().length > 0
              ? h('span', { className: 'drf-nav' },
                h('button', {
                  type: 'button',
                  className: 'drf-nav-button',
                  title: t('previousMatch'),
                  'aria-label': t('previousMatch'),
                  disabled: hits.length === 0,
                  onClick: () => stepMatch(-1),
                }, '↑'),
                h('button', {
                  type: 'button',
                  className: 'drf-nav-button',
                  title: t('nextMatch'),
                  'aria-label': t('nextMatch'),
                  disabled: hits.length === 0,
                  onClick: () => stepMatch(1),
                }, '↓'))
              : null,
            query.length > 0
              ? h('button', {
                type: 'button', className: 'drf-clear', title: t('clear'), 'aria-label': t('clear'),
                onClick: () => {
                  setQuery('')
                  if (inputRef.current && typeof inputRef.current.focus === 'function') inputRef.current.focus()
                },
              }, '×')
              : null),
          h('div', { className: 'drf-meta' },
            h('div', { className: 'drf-scope' },
              h('button', {
                type: 'button',
                className: 'drf-scope-button',
                'data-on': scope === 'loaded' ? 'true' : 'false',
                onClick: () => setScope('loaded'),
              }, t('scopeLoaded')),
              h('button', {
                type: 'button',
                className: 'drf-scope-button',
                'data-on': scope === 'all' ? 'true' : 'false',
                onClick: () => setScope('all'),
              }, t('scopeAll'))),
            h('span', { className: 'drf-meta-status' }, statusText)),
          scopeNote !== undefined ? h('div', { className: 'drf-scope-note' }, scopeNote) : null,
          h('div', { className: 'drf-results', ref: listRef }, body),
          h('div', { className: 'drf-foot' },
            scope === 'all'
              ? h('span', { className: 'drf-scope' },
                h('button', {
                  type: 'button',
                  className: 'drf-action',
                  onClick: () => { setHistoryRun(value => value + 1) },
                }, t('reload')))
              : hasMore
                ? h('button', {
                  type: 'button', className: 'drf-action', disabled: paging, onClick: () => { void loadOlder() },
                }, paging ? t('loadingOlder') : t('loadOlder'))
                : h('span', null),
            truncated ? h('span', { className: 'drf-meta-status' }, t('limited')) : null))
      }

      /** The tab chip's label, rendered through the locale namespace. */
      function ContentSearchTabTitle(props) {
        return h('span', null, translate(props, 'panelTitle'))
      }

      return {
        SearchHeaderButton,
        ContentSearchPanel,
        ContentSearchTabTitle,
        sidebarRight,
        tabRegistry,
        openSearchFromShortcut,
        closeRightSidebar,
        openFailureText: () => openFailure,
      }
    }

    return {
      /** The browser services this bundle needs before it applies. */
      inject: ['slots', 'sessions', 'locale', 'shortcuts'],
      /**
       * Register the tab type and both seats.
       * @param ctx - the client plugin context.
       */
      apply(ctx) {
        // English is the default everywhere; Russian is used only when the
        // Harness itself is running in the `ru` locale.
        ctx.effect(() => {
          const disposers = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'pt'].map(locale =>
            ctx.locale.register(NS, locale, EN))
          disposers.push(ctx.locale.register(NS, 'ru', RU))
          return () => { for (const dispose of disposers) dispose() }
        }, 'chat-findbar: dictionaries')
        const t = ctx.locale.bind(NS)
        const components = createComponents(ctx)

        const desktopFind = {
          'desktop:macos': { code: 'KeyF', modifiers: ['primary'] },
          'desktop:windows': { code: 'KeyF', modifiers: ['primary'] },
          'desktop:linux': { code: 'KeyF', modifiers: ['primary'] },
        }
        const desktopClose = {
          'desktop:macos': { code: 'KeyJ', modifiers: ['control', 'alt'] },
          'desktop:windows': { code: 'KeyJ', modifiers: ['control', 'alt'] },
          'desktop:linux': { code: 'KeyJ', modifiers: ['control', 'alt'] },
        }

        ctx.effect(() => ctx.shortcuts.register({
          id: 'chatFindbar.open',
          label: () => t('commandOpen'),
          aliases: ['поиск по чату', 'find in conversation', 'sublime find'],
          defaults: desktopFind,
          regions: ['page', 'editable', 'terminal'],
          modals: [],
          resolve: () => ({ status: 'handled', run: () => components.openSearchFromShortcut() }),
        }), 'chat-findbar: Ctrl+F')

        ctx.effect(() => ctx.shortcuts.register({
          id: 'chatFindbar.closeSidebar',
          label: () => t('commandCloseSidebar'),
          aliases: ['закрыть правую колонку', 'закрыть правую панель', 'close right sidebar'],
          defaults: desktopClose,
          regions: ['page', 'editable', 'terminal'],
          modals: [],
          resolve: () => ({ status: 'handled', run: () => components.closeRightSidebar() }),
        }), 'chat-findbar: Ctrl+Alt+J')

        // Stage one: the page type. Omitting `patterns` makes it a type opened by
        // kind, which is what the header button and the guide entries do.
        //
        // The registry belongs to the right sidebar package, which may apply
        // after this bundle: reading it once here would leave the panel without
        // a type whenever that happened, and nothing would ever retry. `ctx.inject`
        // waits for the service instead, and replays this registration both when
        // the sidebar finally arrives and when it is replaced.
        const registerTabType = scope => {
          const tabs = components.tabRegistry(scope)
          if (tabs === undefined || typeof tabs.register !== 'function') {
            console.error('chat-findbar: the right sidebar tab registry is unavailable, so the panel has no tab type to open')
            return
          }

          scope.effect(() => tabs.register({
            id: PANEL_ID,
            kind: PANEL_KIND,
            title: () => t('panelTitle'),
          }), 'chat-findbar: tab type')

          // Stage two: the type's body and chip title under its own id. Both are
          // part of the type, so they are registered exactly when it is.
          scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
            name: 'sidebar.right.pane.tab',
            key: PANEL_ID,
            locale: NS,
          }, components.ContentSearchPanel))

          scope.slots.inject('sidebar.right.pane.tab.title', () => scope.slots.register({
            name: 'sidebar.right.pane.tab.title',
            key: PANEL_ID,
            locale: NS,
          }, components.ContentSearchTabTitle))
        }

        if (typeof ctx.inject === 'function') ctx.inject(['sidebarRightTabs'], registerTabType)
        else registerTabType(ctx)

        // The header button does not depend on the registry, so it always appears.
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'chat-findbar-button',
          order: HEADER_ORDER,
          locale: NS,
          label: () => {
            const failure = components.openFailureText()
            return failure === '' ? t('openSearch') : `chat-findbar · ${failure}`
          },
        }, components.SearchHeaderButton))

        // The configurable commands above are the normal Desktop route. This
        // late, unhandled-event fallback also serves environments where the
        // native shortcut bridge is not in use (for example a plain Web window)
        // and keeps the combos working if another local control did not claim
        // the event first. Windows reserves Ctrl+Esc for the Start menu, so
        // the panel-close command uses Ctrl+Alt+J on every desktop platform.
        ctx.effect(() => {
          const onKeyDown = event => {
            if (event.defaultPrevented || event.isComposing || event.repeat) return
            if (!event.ctrlKey || event.metaKey || event.shiftKey) return
            if (event.code === 'KeyF' && !event.altKey) {
              event.preventDefault()
              components.openSearchFromShortcut()
              return
            }
            if (event.code !== 'KeyJ' || !event.altKey) return
            event.preventDefault()
            components.closeRightSidebar()
          }
          window.addEventListener('keydown', onKeyDown)
          return () => window.removeEventListener('keydown', onKeyDown)
        }, 'chat-findbar: fallback Ctrl+F and Ctrl+Alt+J handling')
      },
    }
  },
})
