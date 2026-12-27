// node --test memories.test.mjs   (made-up home folder with its own Git repo)
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'

import { asked, find, hashOf, list, markChecked, pathsIn, remove, undoOf } from './memories.mjs'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-26T12:00:00Z')
const P = 'C--Code-App'
let root, env

const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
const at = (name, project = P) => join(env.claude, 'projects', project, 'memory', name)
const memory = (name, text, days = 5) => {
  write(at(name), text)
  utimesSync(at(name), new Date(NOW - days * DAY), new Date(NOW - days * DAY))
}
const index = (...names) => memory('MEMORY.md', names.map(n => `- [T](${n}) — hook`).join('\n'))
const inbox = more => write(join(env.claude, 'toolbox', 'upgrades.json'), JSON.stringify({ version: 1, nextId: 3, scanned: { a: 1 }, keptChats: { x: 1 }, items: [], ...more }))
const saved = () => JSON.parse(readFileSync(join(env.claude, 'toolbox', 'upgrades.json'), 'utf8'))
const due = (now = NOW) => find({ ...env, now }).map(m => m.id.split('/')[1]).sort()
const hash = name => hashOf(readFileSync(at(name), 'utf8'))
const git = (...args) => {
  const ran = spawnSync('git', ['-C', env.claude, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
  assert.equal(ran.status, 0, ran.stderr)
  return ran.stdout
}
const commit = () => {
  if (!existsSync(join(env.claude, '.git'))) git('init', '-q')
  git('add', '-A')
  git('commit', '-q', '-m', 'save')
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'memories-test-'))
  env = { claude: join(root, '.claude'), home: root, now: NOW }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

test('only memories with a planted fault are listed', () => {
  write(join(root, 'real', 'file.md'), 'x')
  memory('good.md', `see \`~/real/file.md\`, \`~/real/file.md:12\`, \`~/<slug>/x\`, \`~/a/*.md\`, \`src/gone.ts\`, \`npm run x\`, [[not-written-yet]]`)
  memory('gone.md', 'see `~/gone/file.md`')
  memory('lost.md', 'fine text')
  index('good.md', 'gone.md', 'missing.md')
  assert.deepEqual(due(), ['MEMORY.md', 'gone.md', 'lost.md'])
  const faults = Object.fromEntries(find(env).map(m => [m.id.split('/')[1], m.faults]))
  assert.deepEqual(faults['gone.md'], ['names a missing path: ~/gone/file.md'])
  assert.deepEqual(faults['lost.md'], ['not in the index'])
  assert.deepEqual(faults['MEMORY.md'], ['points to a missing memory: missing.md'])
})

test('a relative path is only checked when its first folder is in Downloads, Documents or Desktop', () => {
  write(join(root, 'Downloads', 'My Projects', 'Here', 'x'), '')
  memory('here.md', '`My Projects/Here`, `Elsewhere/gone`, `./gone.ts` and `../gone/x.ts`')
  memory('gone.md', '`My Projects/Old App`')
  index('here.md', 'gone.md')
  assert.deepEqual(due(), ['gone.md'])
})

test('an index longer than what is loaded is a fault', () => {
  memory('a.md', 'x')
  memory('MEMORY.md', '- [T](a.md)\n'.repeat(200))
  assert.deepEqual(due(), [])
  memory('MEMORY.md', '- [T](a.md)\n'.repeat(201))
  assert.deepEqual(due(), ['MEMORY.md'])
})

test('a memory without a fault is due when never checked or checked over 60 days ago, never when just edited', () => {
  memory('old.md', 'x', 100)
  memory('new.md', 'y', 3)
  index('old.md', 'new.md')
  inbox()
  assert.deepEqual(due(), ['old.md'])
  markChecked([[`${P}/old.md`, hash('old.md')]], env)
  assert.deepEqual(due(), [])
  assert.deepEqual(due(NOW + 59 * DAY), ['new.md'])
  assert.deepEqual(due(NOW + 61 * DAY), ['new.md', 'old.md'])
})

test('a kept fault stays quiet until the text changes; other inbox data survives', () => {
  memory('gone.md', 'see `~/gone`')
  index('gone.md')
  inbox({ checkedMemories: { [`${P}/deleted.md`]: { hash: 'x', ms: 1 } } })
  markChecked([[`${P}/gone.md`, hash('gone.md')]], env)
  assert.deepEqual(due(), [])
  assert.deepEqual([saved().keptChats, saved().scanned, Object.keys(saved().checkedMemories)], [{ x: 1 }, { a: 1 }, [`${P}/gone.md`]])
  memory('gone.md', 'now see `~/gone`')
  assert.deepEqual(due(), ['gone.md'])
  assert.throws(() => markChecked([[`${P}/gone.md`, 'old-hash']], env), /changed/)
})

test('a fault that appears after the check is raised, in the index too', () => {
  write(join(root, 'real', 'x'), '')
  memory('a.md', 'see `~/gone` and `~/real`')
  memory('b.md', 'fine')
  index('a.md', 'b.md')
  inbox()
  markChecked(['a.md', 'b.md', 'MEMORY.md'].map(n => [`${P}/${n}`, hash(n)]), env)
  assert.deepEqual(due(), [])
  rmSync(join(root, 'real'), { recursive: true })
  rmSync(at('b.md'))
  assert.deepEqual(due(), ['MEMORY.md', 'a.md'])
})

test('a dropped row hides its memories for 30 days', () => {
  memory('gone.md', 'see `~/gone`')
  index('gone.md')
  inbox({ items: [{ id: 'u1', kind: 'memories', status: 'dropped', droppedMs: NOW, sources: [`${P}/gone.md`] }] })
  assert.deepEqual(due(NOW + 29 * DAY), [])
  assert.deepEqual(due(NOW + 31 * DAY), ['gone.md'])
})

test('remove deletes only an unchanged, saved memory, and Git brings it back', () => {
  memory('a.md', 'alpha')
  memory('b.md', 'beta')
  index('a.md', 'b.md')
  commit()
  const id = `${P}/a.md`
  assert.throws(() => remove(id, 'wrong', env), /changed/)
  assert.throws(() => remove(`${P}/MEMORY.md`, hash('MEMORY.md'), env), /index/)
  assert.throws(() => remove(`${P}/memory.md`, hash('MEMORY.md'), env), /index/)
  memory('a.md', 'alpha two')
  assert.throws(() => remove(id, hash('a.md'), env), /not saved/)
  memory('c.md', 'new')
  assert.throws(() => remove(`${P}/c.md`, hash('c.md'), env), /not saved/)
  write(join(env.claude, '.gitignore'), 'd.md\n')
  memory('d.md', 'ignored')
  assert.throws(() => remove(`${P}/d.md`, hash('d.md'), env), /not saved/)
  assert.ok(existsSync(at('a.md')) && existsSync(at('c.md')) && existsSync(at('d.md')))
  commit()
  const from = remove(id, hash('a.md'), env)
  assert.deepEqual([existsSync(at('a.md')), existsSync(at('b.md'))], [false, true])
  commit()
  git(...undoOf(id, from))
  // Nothing staged, or the automatic save would stop.
  assert.equal(git('diff', '--cached', '--name-only'), '')
  assert.equal(readFileSync(at('a.md'), 'utf8'), 'alpha two')
})

test('nothing outside a memory folder can be removed', () => {
  memory('a.md', 'alpha')
  write(join(env.claude, 'CLAUDE.md'), 'rules')
  commit()
  const bad = ['../CLAUDE.md', `${P}/../../CLAUDE.md`, `${P}\\..\\..\\CLAUDE.md`, '../../CLAUDE.md', `${P}/..`, 'CLAUDE.md', `/${P}/a.md`, 'C:/a.md', `${P}/a.txt`, `${P}/none.md`]
  for (const id of bad) assert.throws(() => remove(id, hashOf('rules'), env), /not a memory id|no such memory/, id)
  // A linked folder.
  mkdirSync(join(env.claude, 'projects', 'Linked'))
  symlinkSync(env.claude, join(env.claude, 'projects', 'Linked', 'memory'), 'junction')
  assert.throws(() => remove('Linked/CLAUDE.md', hashOf('rules'), env), /not a plain file/)
  assert.ok(existsSync(join(env.claude, 'CLAUDE.md')))
})

test('without a Git repo nothing is removed', () => {
  memory('a.md', 'alpha')
  assert.throws(() => remove(`${P}/a.md`, hash('a.md'), env), /Git/)
  assert.ok(existsSync(at('a.md')))
})

test('asked prints only typed words since the last check, newest first, without keys', async () => {
  memory('a.md', 'x', 100)
  index('a.md')
  const user = (content, days, more = {}) => JSON.stringify({ type: 'user', timestamp: new Date(NOW - days * DAY).toISOString(), message: { content }, ...more })
  const chat = join(env.claude, 'projects', P, 'one.jsonl')
  write(chat, [
    user('old words', 90),
    user('newer words', 2),
    user('my pin is SECRET1', 1),
    user('from a helper', 1, { isSidechain: true }),
    user([{ type: 'tool_result', content: 'tool words' }], 1),
    user([{ type: 'tool_result', content: 'a file that says: Your questions have been answered: no' }], 1),
    user('Claude wrote this summary', 1, { isCompactSummary: true }),
    user([{ type: 'tool_result', content: 'Your questions have been answered: "Keep it?"="Keep"' }], 3),
    user('<command-name>/upgrade</command-name>\n<command-args>u8</command-args>', 4),
    JSON.stringify({ type: 'attachment', timestamp: new Date(NOW - DAY).toISOString(), attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'typed meanwhile' } }),
  ].join('\n'))
  const said = await asked(P, env, [/SECRET\d/])
  assert.deepEqual(said.lines.map(l => l.slice(13)), ['typed meanwhile', 'newer words', 'Your questions have been answered: "Keep it?"="Keep"', '/upgrade u8', 'old words'])
  assert.deepEqual([said.hidden, said.left, said.unreadable], [1, 0, 0])
  inbox({ checkedMemories: { [`${P}/a.md`]: { hash: 'x', ms: NOW - 61 * DAY } } })
  assert.deepEqual((await asked(P, env, [/SECRET\d/])).lines.length, 4)
  write(chat, Array.from({ length: 150 }, () => user('w'.repeat(5000), 1)).join('\n'))
  const long = await asked(P, env, [/SECRET\d/])
  assert.ok(long.left > 0 && long.lines.join('').length <= 60_000)
})

test('paths and project lists', () => {
  assert.equal(hashOf('a\r\nb'), hashOf('a\nb'))
  assert.deepEqual(pathsIn('`C:\\a b\\c.md` `D:/x` `~/y/` `~x` `https://a.b/c` `a/b`'), ['C:\\a b\\c.md', 'D:/x', '~/y/', 'a/b'])
  memory('a.md', 'x', 1)
  assert.deepEqual(list(env, ['Other']), [])
  assert.equal(list(env, [P]).length, 1)
})
