// node --test chats.test.mjs   (made-up home folder; the Recycle Bin is faked)
import assert from 'node:assert/strict'
import { closeSync, existsSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'

import { MAX_BYTES, find, isInside, keep, openChats, placesOf, recycle, remove, scratchName } from './chats.mjs'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-12T12:00:00Z')
const id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`

const user = (content, more = {}) => ({ type: 'user', cwd: 'C:\\Code\\App', message: { role: 'user', content }, ...more })
const reply = (text, ...tools) => ({
  type: 'assistant',
  message: { model: 'claude-x', content: [{ type: 'text', text }, ...tools.map(name => ({ type: 'tool_use', name, input: {} }))] },
})
const clear = user('<command-name>/clear</command-name>')

let root, env
const write = (path, text = 'x') => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
const chat = (n, records, { days = 30, folder = 'C--Code-App' } = {}) => {
  const file = join(env.claude, 'projects', folder, `${id(n)}.jsonl`)
  write(file, records.map(r => JSON.stringify(r)).join('\n') + '\n')
  utimesSync(file, new Date(NOW - days * DAY), new Date(NOW - days * DAY))
  return file
}
const side = n => {
  const own = [
    join(env.claude, 'projects', 'C--Code-App', id(n), 'tool-results', 'a.txt'),
    join(env.claude, 'file-history', id(n), 'f@v1'),
    join(env.claude, 'session-env', id(n), 'e.sh'),
    join(env.claude, 'debug', `${id(n)}.txt`),
    join(env.temp, 'abc123', id(n), 'tasks', 't.output'),
    join(env.temp, 's', scratchName(id(n)), 'scratchpad', 'n.txt'),
  ]
  own.forEach(path => write(path))
  return own
}
const windowOpen = (pid, sessionId, daysAgo) =>
  write(join(env.claude, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, startedAt: NOW - daysAgo * DAY }))
const inbox = more =>
  write(join(env.claude, 'toolbox', 'upgrades.json'), JSON.stringify({ version: 1, nextId: 1, scanned: { a: 1 }, items: [], ...more }))
const listed = async (alive = () => true) => Object.fromEntries((await find(env, alive)).chats.map(c => [Number(c.id.slice(0, 8)), c.kind]))
const bin = list => {
  for (const path of list.flatMap(c => c.paths)) rmSync(path, { recursive: true })
  return ''
}
const everyFile = dir =>
  readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => join(e.parentPath, e.name)).sort()

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'chats-test-'))
  env = { claude: join(root, '.claude'), temp: join(root, 'Temp', 'claude'), now: NOW }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

test('empty and small chats are listed, real work is not', async () => {
  chat(1, [clear, { type: 'mode' }], { days: 0.5 })
  chat(2, [user('what is a monad?'), reply('A monoid…'), user('thanks'), reply('Welcome', 'Bash')])
  chat(3, [user('one'), user('two'), user('three')])
  chat(4, [user('build the app'), reply('ok', 'Write')])
  chat(5, [user('new this week'), reply('hi')], { days: 3 })
  chat(6, [clear, { type: 'custom-title', customTitle: 'Mine' }])
  chat(7, [user('ship it'), reply('done'), { type: 'pr-link' }])
  chat(8, [user('ask me'), reply('?'), user([{ type: 'tool_result', content: 'Your questions have been answered: a' }]), user([{ type: 'tool_result', content: 'The user said: b' }])])
  chat(9, [user('<command-name>/probe-my-brain</command-name>')])
  chat(10, [user([{ type: 'image' }])])
  chat(11, [user('delegate'), reply('ok', 'Agent')])
  write(join(env.claude, 'projects', 'C--Code-App', id(11), 'subagents', 'agent-1.jsonl'), JSON.stringify({ ...reply('x', 'Edit'), isSidechain: true }))
  chat(12, [user('a'), { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'b' } }, { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'c' } }])
  assert.deepEqual(await listed(), { 1: 'empty', 2: 'small', 9: 'small', 10: 'small' })
  const two = (await find(env)).chats.find(c => c.id === id(2))
  assert.deepEqual([two.project, two.asked, two.answer, two.commands], ['C:\\Code\\App', ['what is a monad?', 'thanks'], 'Welcome', 1])
})

test('a chat over 4 MB is read in full, and one that cannot be read is never listed', async () => {
  const filler = Array.from({ length: 50 }, () => ({ type: 'attachment', attachment: { type: 'file', text: 'x'.repeat(100_000) } }))
  chat(1, [...filler, user('a'), user('b'), user('c')])
  writeFileSync(chat(2, [clear]), '{"type":"user"\n')
  utimesSync(join(env.claude, 'projects', 'C--Code-App', `${id(2)}.jsonl`), new Date(0), new Date(0))
  const { chats, unreadable } = await find(env)
  assert.deepEqual([chats.length, unreadable], [0, 1])
})

test('open chats, and any active since the oldest open window started, are protected', async () => {
  chat(1, [clear], { days: 30 })
  chat(2, [clear], { days: 1 })
  chat(3, [clear], { days: 20 })
  chat(4, [clear], { days: 25 })
  windowOpen(100, id(1), 2)
  write(join(env.claude, 'jobs', 'j1', 'state.json'), JSON.stringify({ sessionId: id(4) }))
  assert.deepEqual(await listed(), { 3: 'empty' })
  // A window that is gone protects nothing.
  assert.deepEqual(await listed(() => false), { 1: 'empty', 2: 'empty', 3: 'empty' })
  // A window that cannot be read stops everything.
  write(join(env.claude, 'sessions', '101.json'), '{"pid":101}')
  assert.throws(() => openChats(env.claude, () => true))
  await assert.rejects(remove([id(3)], env, { alive: () => true, bin }))
})

test('kept and dropped chats stay out until they change or 30 days pass', async () => {
  const one = chat(1, [clear])
  chat(2, [clear])
  chat(3, [clear])
  inbox({ items: [
    { id: 'u1', kind: 'chats', status: 'dropped', droppedMs: NOW - 5 * DAY, sources: [id(2)] },
    { id: 'u2', kind: 'chats', status: 'dropped', droppedMs: NOW - 31 * DAY, sources: [id(3)] },
  ] })
  assert.deepEqual(keep([id(1), id(9)], env), [id(1)])
  assert.deepEqual(JSON.parse(readFileSync(join(env.claude, 'toolbox', 'upgrades.json'), 'utf8')).scanned, { a: 1 })
  assert.deepEqual(await listed(), { 3: 'empty' })
  utimesSync(one, new Date(NOW - DAY), new Date(NOW - DAY))
  assert.deepEqual(await listed(), { 1: 'empty', 3: 'empty' })
})

test('delete takes only the picked chat and everything it owns', async () => {
  chat(1, [clear])
  const own = side(1)
  chat(2, [user('hi'), reply('hello')])
  side(2)
  write(join(env.claude, 'projects', 'C--Code-App', 'memory', 'MEMORY.md'), 'keep me')
  write(join(env.claude, 'history.jsonl'), JSON.stringify({ sessionId: id(1) }))
  const before = everyFile(root)
  let order
  const result = await remove([id(1)], env, { bin: list => (order = list[0].paths, bin(list)) })
  assert.deepEqual(result, { deleted: [id(1)], refused: [], left: [], problem: '' })
  const gone = [...own, join(env.claude, 'projects', 'C--Code-App', `${id(1)}.jsonl`)]
  assert.deepEqual(everyFile(root), before.filter(path => !gone.includes(path)))
  assert.ok(order.at(-1).endsWith('.jsonl'), 'the transcript goes last')
  assert.deepEqual(await listed(), { 2: 'small' })
})

test('delete refuses anything find does not list', async () => {
  chat(1, [user('a'), user('b'), user('c')])
  chat(2, [user('edit'), reply('ok', 'Edit')])
  chat(3, [clear], { folder: 'one' })
  chat(3, [clear], { folder: 'two' })
  const before = everyFile(root)
  const never = () => assert.fail('nothing should be deleted')
  const result = await remove([id(1), id(2), id(3), id(4)], env, { bin: never })
  assert.deepEqual([result.deleted, result.refused], [[], [id(1), id(2), id(3), id(4)]])
  for (const bad of ['..', '*', 'memory', `${id(1)}/..`, '', id(1).slice(1)]) {
    await assert.rejects(remove([bad], env, { bin: never }), /not a chat id/)
  }
  await assert.rejects(remove([], env, { bin: never }), /no chat ids/)
  assert.deepEqual(everyFile(root), before)
})

test('a chat that grew after it was suggested is refused', async () => {
  chat(1, [user('a'), reply('b')])
  assert.deepEqual(await listed(), { 1: 'small' })
  chat(1, [user('a'), reply('b'), user('c'), user('d')], { days: 0 })
  assert.deepEqual((await remove([id(1)], env, { bin })).refused, [id(1)])
})

test('a link in place of a chat folder is never followed', async () => {
  chat(1, [clear])
  const outside = join(root, 'precious')
  write(join(outside, 'a.txt'))
  mkdirSync(join(env.claude, 'file-history'), { recursive: true })
  symlinkSync(outside, join(env.claude, 'file-history', id(1)), 'junction')
  assert.throws(() => placesOf(id(1), 'C--Code-App', env), /a link/)
  assert.deepEqual((await remove([id(1)], env, { bin })).refused, [id(1)])
  assert.ok(existsSync(join(outside, 'a.txt')))
})

test('what could not be deleted is reported', async () => {
  chat(1, [clear])
  const result = await remove([id(1)], env, { bin: () => 'in use' })
  assert.deepEqual([result.deleted, result.left.length, result.problem], [[], 1, 'in use'])
})

test('pasted markup is a prompt, the app\'s own tags are not', async () => {
  chat(1, [user('<div>fix this</div>')])
  chat(2, [user('<a/>'), user('<b/>'), user('<c/>')])
  chat(3, [clear, user('<local-command-stdout></local-command-stdout>'), user('<system-reminder>x</system-reminder>')])
  assert.deepEqual(await listed(), { 1: 'small', 3: 'empty' })
})

test('a chat too big for the Recycle Bin is not listed', async () => {
  chat(1, [clear])
  const big = join(env.temp, 's', scratchName(id(1)), 'big.bin')
  write(big)
  const fd = openSync(big, 'r+')
  ftruncateSync(fd, MAX_BYTES + 1)
  closeSync(fd)
  assert.deepEqual(await listed(), {})
})

test('a path on another drive or above the folder is outside', () => {
  assert.equal(isInside('C:\\a', 'C:\\a\\b'), true)
  for (const path of ['C:\\a', 'C:\\ab', 'C:\\', 'D:\\a\\b', 'C:\\a\\..\\b']) assert.equal(isInside('C:\\a', path), false)
})

// Uses the real Recycle Bin with one tiny file, so it only runs when asked: BIN_TEST=1.
test('one locked chat does not stop the others', { skip: !process.env.BIN_TEST }, async () => {
  const { spawn } = await import('node:child_process')
  const [locked, free] = ['locked.txt', 'frée.txt'].map(name => join(root, name))
  write(locked)
  write(free)
  const holder = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${locked}','Open','Read','None'); 'held'; Start-Sleep 60`])
  try {
    await new Promise(done => holder.stdout.once('data', done))
    const problem = recycle([{ id: 'one', paths: [locked] }, { id: 'two', paths: [free] }])
    assert.match(problem, /^one: /)
    assert.deepEqual([existsSync(locked), existsSync(free)], [true, false])
  } finally {
    holder.kill()
    await new Promise(done => holder.once('exit', done))
  }
})

test('the scratch folder rule', () => {
  assert.equal(scratchName('8beeabca-ba08-4636-842f-a10e8baf449f'), '889936207402')
})
