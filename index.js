/**
 * Host half of the Russian chat find bar.
 *
 * The browser half owns Ctrl+F, the find panel, cycling and jumping. This half
 * searches only the visible dialogue of one session: user messages and the
 * final text blocks of assistant messages. Reasoning (`thinking`) blocks,
 * tool calls, tool results, developer/system context and streamed attempts
 * are deliberately excluded.
 *
 * Live sessions are indexed incrementally in memory: the first query reads the
 * current session log once, later queries consume only newly appended events.
 * The cache is a derived, read-only view; the session log remains the source
 * of truth. Persisted cold sessions are read on demand.
 */

/** Registration path of the authenticated Host fetch route. */
const SEARCH_PATH = '/api/chat-findbar.search'
const DIALOGUE_PATH = '/api/chat-findbar.dialogue'

/** Occurrences returned by one page when the caller does not choose. */
const DEFAULT_LIMIT = 100

/** Hard cap on one page. */
const MAX_LIMIT = 300

/** Characters kept on each side of an occurrence for the panel snippet. */
const CONTEXT_WINDOW = 480

/** Search caches retained for recent sessions before the oldest is evicted. */
const MAX_SESSION_CACHES = 24

/** Localized Host-facing error messages; English is the default. */
const ERRORS = {
  en: {
    badUrl: 'Could not read the request URL',
    missingSession: 'Missing session id',
    missingQuery: 'Missing search query',
    badLimit: 'Invalid page size',
    badCursor: 'Invalid continuation cursor',
    badQuery: 'Invalid search query',
    readFailed: 'Could not read the session conversation',
    notFound: 'Session not found or its log is unavailable',
  },
  ru: {
    badUrl: 'Не удалось прочитать адрес запроса',
    missingSession: 'Не передан идентификатор сессии',
    missingQuery: 'Не передан поисковый запрос',
    badLimit: 'Некорректный размер страницы',
    badCursor: 'Некорректная позиция продолжения поиска',
    badQuery: 'Некорректный поисковый запрос',
    readFailed: 'Не удалось прочитать переписку сессии',
    notFound: 'Сессия не найдена или её журнал недоступен',
  },
}

/** Pick Russian only for explicit `lang=ru`; everything else defaults to English. */
function requestLanguage(url) {
  return url.searchParams.get('lang') === 'ru' ? 'ru' : 'en'
}

/** Build one localized JSON error response. */
function errorResponse(language, key, status, detail) {
  const base = ERRORS[language] && ERRORS[language][key] ? ERRORS[language][key] : ERRORS.en[key]
  return json({ error: detail ? `${base}: ${detail}` : base }, status)
}

/** Host services required before the route can be registered. */
export const inject = ['connection']

/** Read optional services without throwing during partial activation. */
function connectionOf(ctx) {
  try { return ctx.get('connection') } catch (error) { return undefined }
}

/** Register the read-only search route. */
export function apply(ctx) {
  const connection = connectionOf(ctx)
  const register = connection && connection.fetch && typeof connection.fetch.register === 'function'
    ? connection.fetch.register.bind(connection.fetch)
    : undefined
  if (register === undefined) {
    ctx.logger?.warn?.('chat-findbar: the connection service provides no fetch route registry')
    return
  }
  const caches = new Map()
  ctx.effect(() => register({
    path: SEARCH_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: request => respond(ctx, request, caches),
  }), 'chat-findbar: search route')
  ctx.effect(() => register({
    path: DIALOGUE_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: request => respondDialogue(ctx, request, caches),
  }), 'chat-findbar: visible-dialogue route')
  ctx.effect(() => () => { caches.clear() }, 'chat-findbar: clear search cache')
}

/** Escape one literal query token for use inside a regular expression. */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Compile a literal phrase into a whitespace-flexible case-insensitive matcher. */
function compilePattern(query) {
  const tokens = String(query || '').trim().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return undefined
  try {
    return new RegExp(tokens.map(escapeRegExp).join('\\s+'), 'giu')
  } catch (error) { return undefined }
}

/** Scan one text with a compiled matcher, returning non-overlapping occurrences. */
function scanMatches(text, pattern) {
  if (!pattern || typeof text !== 'string' || text.length === 0) return []
  pattern.lastIndex = 0
  const found = []
  let match
  while ((match = pattern.exec(text)) !== null) {
    if (match[0].length === 0) { pattern.lastIndex += 1; continue }
    found.push({ index: match.index, length: match[0].length })
  }
  return found
}

/** Find every literal occurrence in one text. */
export function findMatches(text, query) {
  const pattern = compilePattern(query)
  return pattern === undefined ? [] : scanMatches(text, pattern)
}

/** Join only visible text blocks of a message's content. */
function textBlocks(content) {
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
 * Visible text of one session event for chat search.
 *
 * `assistant/message` keeps `text` blocks only. Its `reasoning` and `tool-call`
 * blocks are intentionally skipped, as are all technical event types.
 * @param event - a SessionEvent.
 * @returns visible dialogue text, or an empty string.
 */
export function chatTextFromEvent(event) {
  if (!event || typeof event !== 'object') return ''
  const data = event.data && typeof event.data === 'object' ? event.data : undefined
  if (data === undefined) return ''
  if (event.type === 'user/message') {
    return textBlocks(data.content) || textBlocks(data.message && data.message.content)
  }
  if (event.type === 'assistant/message') {
    const message = data.message
    return textBlocks(message && message.content)
  }
  return ''
}

/**
 * Build searchable dialogue documents from a sequence of session events.
 * @param events - session events in log order.
 * @returns one document per non-empty visible user/assistant message.
 */
export function buildChatDocuments(events) {
  const messages = []
  let turn = 0
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]
    if (!event || typeof event !== 'object') continue
    if (event.data && typeof event.data.turn === 'number') turn = event.data.turn
    const text = chatTextFromEvent(event)
    if (text.length === 0) continue
    messages.push({
      seq: event.seq,
      type: event.type,
      role: event.type === 'user/message' ? 'user' : 'assistant',
      turn: event.data && typeof event.data.turn === 'number' ? event.data.turn : turn,
      text,
    })
  }
  return messages
}

/** Add only newly appended events to an in-memory live-session cache. */
function appendEvents(cache, events) {
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]
    if (!event || typeof event !== 'object') continue
    if (event.data && typeof event.data.turn === 'number') cache.turn = event.data.turn
    const text = chatTextFromEvent(event)
    if (text.length === 0) continue
    cache.messages.push({
      seq: event.seq,
      type: event.type,
      role: event.type === 'user/message' ? 'user' : 'assistant',
      turn: event.data && typeof event.data.turn === 'number' ? event.data.turn : cache.turn,
      text,
    })
  }
}

/** Keep the cache map bounded without disturbing the session being searched. */
function rememberCache(caches, sessionId, cache) {
  caches.set(sessionId, cache)
  while (caches.size > MAX_SESSION_CACHES) {
    const oldest = caches.keys().next().value
    if (oldest === undefined || oldest === sessionId) break
    caches.delete(oldest)
  }
}

/** Read the complete visible dialogue of a live session, incrementally. */
function liveDocuments(ctx, sessionId, caches) {
  const sessions = readService(ctx, 'sessions')
  const live = sessions && typeof sessions.get === 'function' ? sessions.get(sessionId) : undefined
  if (!live || typeof live.seq !== 'number' || typeof live.snapshotEvents !== 'function') return undefined

  let cache = caches.get(sessionId)
  const liveSeq = live.seq
  const needsReset = cache === undefined || cache.mode !== 'live'
    || !Number.isInteger(cache.nextSeq) || cache.nextSeq > liveSeq
  if (needsReset) {
    cache = { mode: 'live', nextSeq: 0, turn: 0, messages: [] }
  }
  if (cache.nextSeq < liveSeq) {
    const events = live.snapshotEvents(cache.nextSeq)
    appendEvents(cache, Array.isArray(events) ? events : [])
    cache.nextSeq = liveSeq
  }
  rememberCache(caches, sessionId, cache)
  return cache.messages
}

/** Read the visible dialogue of a persisted session that is not live. */
async function coldDocuments(ctx, sessionId, caches) {
  const query = readService(ctx, 'sessionQuery')
  if (!query || typeof query.readSession !== 'function') return undefined
  const snapshot = await query.readSession(sessionId)
  const events = snapshot && Array.isArray(snapshot.events) ? snapshot.events : []
  const cache = { mode: 'cold', nextSeq: 0, turn: 0, messages: buildChatDocuments(events) }
  cache.nextSeq = events.length > 0 && typeof events[events.length - 1].seq === 'number'
    ? events[events.length - 1].seq + 1
    : 0
  rememberCache(caches, sessionId, cache)
  return cache.messages
}

/** Read a numeric query parameter, returning `undefined` when absent. */
function numberParam(url, name) {
  const raw = url.searchParams.get(name)
  if (raw === null || raw.length === 0) return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : NaN
}

/** Answer one GET with a page of occurrence-level hits from visible chat text. */
async function respond(ctx, request, caches) {
  let url
  try { url = new URL(request.url) } catch (error) {
    return errorResponse('en', 'badUrl', 400)
  }
  const language = requestLanguage(url)

  const sessionId = url.searchParams.get('sessionId')
  const query = url.searchParams.get('query')
  if (sessionId === null || sessionId.length === 0) return errorResponse(language, 'missingSession', 400)
  if (query === null || query.trim().length === 0) return errorResponse(language, 'missingQuery', 400)

  const rawLimit = numberParam(url, 'limit')
  if (Number.isNaN(rawLimit) || (rawLimit !== undefined && rawLimit < 1)) {
    return errorResponse(language, 'badLimit', 400)
  }
  const limit = rawLimit === undefined ? DEFAULT_LIMIT : Math.min(Math.floor(rawLimit), MAX_LIMIT)

  const rawCursor = numberParam(url, 'cursor')
  if (Number.isNaN(rawCursor) || (rawCursor !== undefined && (!Number.isInteger(rawCursor) || rawCursor < 0))) {
    return errorResponse(language, 'badCursor', 400)
  }
  const offset = rawCursor === undefined ? 0 : rawCursor

  const pattern = compilePattern(query)
  if (pattern === undefined) return errorResponse(language, 'badQuery', 400)

  let messages
  try {
    messages = await resolveMessages(ctx, sessionId, caches)
  } catch (error) {
    return errorResponse(language, 'readFailed', 500, messageOf(error))
  }
  if (messages === undefined) return errorResponse(language, 'notFound', 404)

  // Count every occurrence in the dialogue, but materialize only the requested
  // page. This keeps the exact total cheap even for a very long conversation.
  let total = 0
  const items = []
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i]
    const found = scanMatches(message.text, pattern)
    for (let j = 0; j < found.length; j += 1) {
      if (total >= offset && total < offset + limit) {
        items.push(projectHit(message, found[j].index, found[j].length))
      }
      total += 1
    }
  }

  return json({
    items,
    total,
    nextCursor: offset + items.length < total ? String(offset + items.length) : null,
  }, 200)
}

/** Resolve the visible-message corpus for one session, live or persisted. */
async function resolveMessages(ctx, sessionId, caches) {
  const live = liveDocuments(ctx, sessionId, caches)
  return live === undefined ? coldDocuments(ctx, sessionId, caches) : live
}

/** Return the complete visible dialogue used by the Client's local find loop. */
async function respondDialogue(ctx, request, caches) {
  let url
  try { url = new URL(request.url) } catch (error) {
    return errorResponse('en', 'badUrl', 400)
  }
  const language = requestLanguage(url)
  const sessionId = url.searchParams.get('sessionId')
  if (sessionId === null || sessionId.length === 0) return errorResponse(language, 'missingSession', 400)

  let messages
  try {
    messages = await resolveMessages(ctx, sessionId, caches)
  } catch (error) {
    return errorResponse(language, 'readFailed', 500, messageOf(error))
  }
  if (messages === undefined) return errorResponse(language, 'notFound', 404)
  return json({ messages }, 200)
}

/**
 * Shape one visible-message occurrence into a hit with a bounded text window.
 * @param message - one document produced by buildChatDocuments.
 * @param at - absolute occurrence offset in message.text.
 * @param matchLength - matched text length (whitespace may differ from query).
 */
function projectHit(message, at, matchLength) {
  const text = typeof message.text === 'string' ? message.text : ''
  const start = Math.max(0, at - CONTEXT_WINDOW)
  const end = Math.min(text.length, at + matchLength + CONTEXT_WINDOW)
  return {
    seq: typeof message.seq === 'number' ? message.seq : undefined,
    type: typeof message.type === 'string' ? message.type : '',
    time: undefined,
    surface: undefined,
    text: text.slice(start, end),
    index: at - start,
    matchLength,
    occurrence: at,
    clippedStart: start > 0,
    clippedEnd: end < text.length,
    turn: typeof message.turn === 'number' ? message.turn : undefined,
  }
}

/** One service from the Host context, or undefined. */
function readService(ctx, name) {
  try {
    const direct = ctx.get(name)
    if (direct !== undefined) return direct
  } catch (error) { /* fall through to the property */ }
  try { return ctx[name] } catch (error) { return undefined }
}

/** An error's message, defensively. */
function messageOf(error) {
  try { return error && error.message !== undefined ? String(error.message) : String(error) } catch (inner) { return 'unknown error' }
}

/** One JSON response. */
function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}
