import assert from 'node:assert/strict'
import { apply, buildChatDocuments } from '../index.js'

const user = (seq, text) => ({
  type: 'user/message', seq, time: 1000 + seq,
  data: { content: [{ type: 'text', text }] },
})
const assistant = (seq, blocks) => ({
  type: 'assistant/message', seq, time: 1000 + seq,
  data: { turn: 1, step: 1, message: { role: 'assistant', content: blocks } },
})
const reasoning = text => ({ type: 'reasoning', text })
const toolCall = () => ({ type: 'tool-call', id: 'call', name: 'grep', arguments: '{"query":"бит"}' })
const text = value => ({ type: 'text', text: value })

// Only visible user/assistant text: no reasoning, tool calls, tool results,
// developer context, or streamed attempts.
const sample = [
  user(0, 'Бит и ещё бит. БИТ!'),
  assistant(1, [reasoning('бит бит бит — скрытые размышления'), toolCall(), text('Ответ: бит\nбит')]),
  { type: 'tool/result', seq: 2, data: { message: { content: [text('бит из инструмента')] } } },
  { type: 'developer/message', seq: 3, data: { message: { content: [text('бит из контекста')] } } },
  { type: 'assistant/attempt', seq: 4, data: { stream: [{ chunk: { text: 'бит из потока' } }] } },
]
const docs = buildChatDocuments(sample)
assert.equal(docs.length, 2)
assert.equal(docs[0].role, 'user')
assert.equal(docs[1].role, 'assistant')
assert.equal(docs[1].text, 'Ответ: бит\nбит')
assert.ok(!docs.some(doc => /скрыт|инструмент|контекст|поток/.test(doc.text)))

const routes = new Map()
const liveSessions = new Map()
const coldEvents = new Map()
let readSessionCount = 0
const ctx = {
  get(name) {
    if (name === 'connection') {
      return { fetch: { register(definition) { routes.set(definition.path, definition.fetch); return () => {} } } }
    }
    if (name === 'sessions') {
      return { get: id => liveSessions.get(id) }
    }
    if (name === 'sessionQuery') {
      return {
        readSession: async id => {
          readSessionCount += 1
          if (!coldEvents.has(id)) throw new Error('session not found')
          return { events: coldEvents.get(id) }
        },
      }
    }
    return undefined
  },
  effect(fn) { return fn() },
  logger: { warn() {} },
}

function liveSession(events) {
  const calls = []
  return {
    calls,
    get seq() { return events.length === 0 ? 0 : events[events.length - 1].seq + 1 },
    snapshotEvents(from = 0) {
      calls.push(from)
      return events.filter(event => event.seq >= from)
    },
  }
}

apply(ctx)
const run = async (sessionId, query, extra = '') => {
  const response = await routes.get('/api/chat-findbar.search')(new Request(
    `http://local/api/chat-findbar.search?sessionId=${encodeURIComponent(sessionId)}&query=${encodeURIComponent(query)}${extra}`,
  ))
  return { status: response.status, body: await response.json() }
}
const dialogue = async sessionId => {
  const response = await routes.get('/api/chat-findbar.dialogue')(new Request(
    `http://local/api/chat-findbar.dialogue?sessionId=${encodeURIComponent(sessionId)}`,
  ))
  return { status: response.status, body: await response.json() }
}

const s1 = liveSession(sample)
const s2 = liveSession([user(0, 'x '.repeat(400) + 'x')])
const s3 = liveSession([user(0, 'Первая\nстрока и "кавычки" — точка.'), user(1, 'a+b (c) [d] $ ^ . * ?')])
liveSessions.set('s1', s1)
liveSessions.set('s2', s2)
liveSessions.set('s3', s3)

let result = await run('s1', 'бит')
assert.equal(result.status, 200)
assert.equal(result.body.total, 5, 'counts occurrences only in visible dialogue text')
assert.equal(result.body.items.length, 5)
assert.deepEqual(result.body.items.map(hit => hit.seq), [0, 0, 0, 1, 1])
for (const hit of result.body.items) {
  assert.equal(hit.text.slice(hit.index, hit.index + hit.matchLength).toLowerCase(), 'бит')
}
assert.equal(s1.calls[0], 0, 'first live search reads from the start of the session log')

const beforeIncrement = s1.calls.length
// The event list captured by the mock session is the sample array itself.
sample.push(user(5, 'Новый плагин для поиска'))
const afterAppend = await run('s1', 'плагин')
assert.equal(afterAppend.status, 200)
assert.equal(afterAppend.body.total, 1)
assert.equal(afterAppend.body.items[0].seq, 5)
assert.equal(s1.calls.length, beforeIncrement + 1)
assert.equal(s1.calls.at(-1), 5, 'a later query reads only newly appended events')

let page = await run('s1', 'бит', '&limit=2')
assert.equal(page.body.items.length, 2)
assert.equal(page.body.total, 5)
assert.equal(page.body.nextCursor, '2')
page = await run('s1', 'бит', '&limit=2&cursor=2')
assert.equal(page.body.nextCursor, '4')
page = await run('s1', 'бит', '&limit=2&cursor=4')
assert.equal(page.body.items.length, 1)
assert.equal(page.body.nextCursor, null)

result = await run('s3', 'первая строка')
assert.equal(result.body.total, 1)
assert.equal(result.body.items[0].text.slice(0, 13), 'Первая\nстрока')

result = await run('s3', 'a+b (c) [d]')
assert.equal(result.body.total, 1, 'regexp metacharacters are literal query data')

result = await run('s2', 'x', '&limit=10')
assert.equal(result.body.total, 401, 'the total is exact after a short page')
assert.equal(result.body.items.length, 10)

// A persisted, non-live session falls back to the Session Query exact read.
coldEvents.set('cold', [user(0, 'Холодная переписка хранит слово «найдено».')])
result = await run('cold', 'найдено')
assert.equal(result.status, 200)
assert.equal(result.body.total, 1)
assert.equal(readSessionCount, 1)
assert.equal(result.body.items[0].seq, 0)

const visible = await dialogue('s3')
assert.equal(visible.status, 200)
assert.deepEqual(visible.body.messages.map(message => message.text), [
  'Первая\nстрока и "кавычки" — точка.',
  'a+b (c) [d] $ ^ . * ?',
])
assert.ok(visible.body.messages.every(message => Number.isInteger(message.seq)))
assert.ok(!visible.body.messages.some(message => /reasoning|инструмент/.test(message.text)))

const missing = await routes.get('/api/chat-findbar.search')(new Request('http://local/api/chat-findbar.search?sessionId=s1'))
assert.equal(missing.status, 400)
assert.match((await missing.json()).error, /Missing search query/)

const missingRu = await routes.get('/api/chat-findbar.search')(new Request('http://local/api/chat-findbar.search?sessionId=s1&lang=ru'))
assert.equal(missingRu.status, 400)
assert.match((await missingRu.json()).error, /Не передан/)

const badCursor = await routes.get('/api/chat-findbar.search')(new Request('http://local/api/chat-findbar.search?sessionId=s1&query=бит&cursor=-1'))
assert.equal(badCursor.status, 400)

console.log('host tests passed: visible-text corpus, reasoning exclusion, incremental live cache, total, paging, whitespace, literal escaping, validation')
