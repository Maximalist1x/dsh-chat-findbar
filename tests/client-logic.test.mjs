import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
let source = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8')

// Expose the pure search helpers to this test without exporting test-only
// symbols from the browser bundle itself.
const marker = '      return {\n        SearchHeaderButton,'
assert.ok(source.includes(marker), 'client factory return shape changed; update this test')
source = source.replace(marker,
  '      globalThis.__chatFindbarTest = { findMatches, searchDocuments, snippetParts, sentenceWindow, escapeRegExp, visibleChatText, buildDocuments, chooseRenderedRow };\n'
  + marker)

const listeners = []
const win = {
  __ModuleLoader__: { load(definition) { globalThis.__definition = definition } },
  addEventListener(name, listener) { listeners.push({ name, listener }) },
  removeEventListener() {},
  setTimeout,
  clearTimeout,
}
globalThis.window = win
new Function('window', source)(win)

const noop = () => {}
const { apply } = globalThis.__definition.factory(name => {
  if (name !== 'react') throw new Error(`unexpected require ${name}`)
  return {
    createElement() { return undefined },
    useState() { return [undefined, noop] },
    useEffect: noop,
    useMemo(fn) { return fn() },
    useRef(value) { return { current: value } },
    useCallback(fn) { return fn },
  }
})

const ctx = {
  effect(fn) { fn(); return noop },
  locale: {
    register(ns, locale, dict) { globalThis.__localeRegistrations.push({ ns, locale, dict }); return noop },
    bind() { return key => key },
    getLocale() { return { active: 'en' } },
  },
  slots: {
    inject(_name, fn) { fn(); return noop },
    register() { return noop },
  },
  inject(_names, fn) { fn(ctx); return noop },
  shortcuts: { register(command) { globalThis.__registeredShortcuts.push(command); return noop } },
  get(name) { return name === 'sidebarRightTabs' ? { register() { return noop } } : undefined },
}

globalThis.__registeredShortcuts = []
globalThis.__localeRegistrations = []
apply(ctx)
const { findMatches, searchDocuments, snippetParts, sentenceWindow, escapeRegExp, visibleChatText, buildDocuments, chooseRenderedRow } =
  globalThis.__chatFindbarTest
const shortcuts = globalThis.__registeredShortcuts
const openCommand = shortcuts.find(command => command.id === 'chatFindbar.open')
const closeCommand = shortcuts.find(command => command.id === 'chatFindbar.closeSidebar')
assert.ok(openCommand && closeCommand)
const english = globalThis.__localeRegistrations.find(entry => entry.locale === 'en')
const russian = globalThis.__localeRegistrations.find(entry => entry.locale === 'ru')
const chinese = globalThis.__localeRegistrations.find(entry => entry.locale === 'zh')
assert.equal(english.dict.panelTitle, 'Search chat')
assert.equal(russian.dict.panelTitle, 'Поиск по чату')
assert.equal(chinese.dict.panelTitle, 'Search chat', 'non-Russian locales default to English')
for (const [key, value] of Object.entries(russian.dict)) {
  assert.equal(typeof english.dict[key], typeof value, `English locale is missing ${key}`)
}
assert.deepEqual(openCommand.defaults['desktop:windows'], { code: 'KeyF', modifiers: ['primary'] })
assert.deepEqual(closeCommand.defaults['desktop:windows'], { code: 'KeyJ', modifiers: ['control', 'alt'] })
assert.equal(openCommand.resolve({ modal: 'other', target: null }).status, 'handled', 'Ctrl+F is not blocked by a background menu/modal in the command resolver')
assert.equal(closeCommand.resolve({ modal: 'other', target: null }).status, 'handled')

assert.equal(escapeRegExp('a+b (c) [d].*?'), 'a\\+b \\(c\\) \\[d\\]\\.\\*\\?')

const found = findMatches('Бит и ещё бит. БИТ!', 'бит')
assert.equal(found.length, 3)
for (const match of found) {
  assert.equal('Бит и ещё бит. БИТ!'.slice(match.index, match.index + match.length).toLowerCase(), 'бит')
}
assert.deepEqual(findMatches('Первая\nстрока', 'первая строка'), [{ index: 0, length: 13 }])
assert.deepEqual(findMatches('a+b (c) [d] $ ^ . * ?', 'a+b (c) [d]'), [{ index: 0, length: 11 }])
assert.deepEqual(findMatches('abc', '   '), [])

const userEvent = {
  type: 'user/message', seq: 10,
  data: { content: [{ type: 'text', text: 'Видимый вопрос' }] },
}
const assistantEvent = {
  type: 'assistant/message', seq: 11,
  data: { turn: 4, message: { content: [
    { type: 'reasoning', text: 'Скрытые размышления' },
    { type: 'tool-call', name: 'grep', arguments: '{"query":"секрет"}' },
    { type: 'text', text: 'Видимый ответ' },
  ] } },
}
const technicalEvent = { type: 'tool/result', seq: 12, data: { message: { content: [{ type: 'text', text: 'Вывод инструмента' }] } } }
const liveEntries = [
  { type: 'event', event: userEvent },
  { type: 'event', event: assistantEvent },
  { type: 'event', event: technicalEvent },
  { type: 'transient', event: { type: 'assistant/live-chunk', seq: 13, data: { chunk: { text: 'Поток' } } } },
]
assert.equal(visibleChatText(userEvent), 'Видимый вопрос')
assert.equal(visibleChatText(assistantEvent), 'Видимый ответ')
assert.equal(visibleChatText(technicalEvent), '')
const visibleDocs = buildDocuments(liveEntries)
assert.deepEqual(visibleDocs.map(doc => doc.text), ['Видимый вопрос', 'Видимый ответ'])
assert.equal(visibleDocs[1].turn, 4)
assert.ok(!visibleDocs.some(doc => /Скрытые|секрет|Вывод инструмента|Поток/.test(doc.text)))

const docs = [
  { seq: 1, turn: 1, step: 1, type: 'user/message', role: 'user', live: false, time: 1, text: 'бит и ещё бит' },
  { seq: 2, turn: 1, step: 2, type: 'assistant/message', role: 'assistant', live: false, time: 2, text: 'без совпадений' },
  { seq: 3, turn: 2, step: 1, type: 'user/message', role: 'user', live: false, time: 3, text: 'БИТ!' },
]
const local = searchDocuments(docs, 'бит')
assert.equal(local.total, 3)
assert.equal(local.hits.length, 3, 'one hit per occurrence, including two in one message')
assert.deepEqual(local.hits.map(hit => hit.seq), [1, 1, 3])
assert.deepEqual(local.hits.map(hit => hit.ordinal), [0, 1, 0], 'the match order inside the DOM row is known')
assert.equal(local.hits[0].key, '1:0')
assert.ok(local.hits[1].key !== local.hits[0].key)
assert.equal(local.truncated, false)

const firstParts = snippetParts(local.hits[0], 'бит')
assert.equal(firstParts.match, 'бит')
assert.match(firstParts.prefix + firstParts.match + firstParts.suffix, /бит и ещё бит/)
assert.equal(snippetParts(local.hits[1], 'бит').match, 'бит')

const multi = 'Первое предложение. Второе предложение! Третье.'
const second = sentenceWindow(multi, multi.indexOf('Второе'), 6)
assert.equal(second.text, 'Второе предложение!')
assert.equal(second.index, 0)
const quoted = 'Он сказал: «Это искомая фраза». Потом ушёл.'
const middle = sentenceWindow(quoted, quoted.indexOf('искомая'), 'искомая'.length)
assert.equal(middle.text, 'Он сказал: «Это искомая фраза».')
assert.equal(middle.text.slice(middle.index, middle.index + 'искомая'.length), 'искомая')
const paragraphs = 'Первое без точки\n\nВторое со словом искомая и всё'
assert.equal(sentenceWindow(paragraphs, paragraphs.indexOf('искомая'), 'искомая'.length).text,
  'Второе со словом искомая и всё')

const lots = Array.from({ length: 2100 }, (_, index) => ({ ...docs[0], seq: index + 1, text: 'бит', key: String(index) }))
const capped = searchDocuments(lots, 'бит')
assert.equal(capped.total, 2100, 'the counter is exact even past the 300-hit display cap')
assert.equal(capped.hits.length, 300)
assert.equal(capped.truncated, true)
assert.ok(capped.hits.every(hit => hit.text === 'бит'))

// DSH can render a folded/summary copy and the real answer copy with the same
// data-chat-node-key. The locator must pick the one that actually contains the
// query, otherwise Enter moves only the result list and the chat stays still.
const foldedCopy = { textContent: 'Обработано за 3 секунды', getClientRects() { return [{}] } }
const realCopy = { textContent: 'Настоящий ответ со словом поиск', getClientRects() { return [{}] } }
assert.equal(chooseRenderedRow([foldedCopy, realCopy], 'поиск'), realCopy)
assert.equal(chooseRenderedRow([{ ...realCopy, textContent: 'огромный внешний блок с поиск внутри' }, realCopy], 'поиск'), realCopy)

console.log('client logic tests passed: literal matching, escaping, per-occurrence hits, exact total, snippets, cap')
