// save-setup: fake keys (every key in here is made up)
// node --test helper.test.mjs    runs offline: no helper is started and no allowance is spent.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { agySettings, copyImages, findImages, hideEmails, parseAgy, refusals, runAgy } from './vendors.mjs'

const HELPER = join(dirname(fileURLToPath(import.meta.url)), 'helper.mjs')
const dir = mkdtempSync(join(tmpdir(), 'helper-test-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const file = (name, text) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true })
  writeFileSync(join(dir, name), text)
  return name
}
const helper = (args, env = {}) => spawnSync(process.execPath, [HELPER, ...args], {
  cwd: dir, encoding: 'utf8', env: { ...process.env, HELPER_DRY_RUN: '1', HELPER_TEST: '1', HELPER_DATA: join(dir, 'data'), ...env },
})

for (const v of ['agy', 'codex', 'grok']) {
  test(`${v}: .env files and keys are refused, course work is allowed`, () => {
    const env = helper(['ask', `--${v}`, '--file', file('.env', 'A=1'), 'hi'])
    assert.equal(env.status, 1)
    assert.match(env.stderr, /Blocked by the privacy guard/)
    const key = helper(['ask', `--${v}`, '--file', file('notes.md', 'password: "hunter2hunter2"'), 'hi'])
    assert.match(key.stderr, /hard-coded secret/)
    assert.match(helper(['ask', `--${v}`, 'my key is sk-abcdefghijklmnopqrstuvwx']).stderr, /Blocked/)
    const ok = helper(['ask', `--${v}`, '--file', file('csc101/a1.md', 'homework'), 'hi'])
    assert.equal(ok.status, 0, ok.stderr)
    assert.equal(JSON.parse(ok.stdout).vendor, v)
  })
}

test('the free hub models still refuse course work', () => {
  const r = helper(['ask', '--file', file('csc101/a1.md', 'homework'), 'hi'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /Blocked/)
})

test('only one helper at a time, and a valid model name', () => {
  assert.match(helper(['ask', '--agy', '--grok', 'hi']).stderr, /pick one/)
  assert.match(helper(['ask', '--codex', '--model', 'a & calc', 'hi']).stderr, /invalid --model/)
})

test('image: refuses a blocked reference and a bad name, and never allows commands', () => {
  assert.match(helper(['image', '--out', 'x', '--ref', '.env', 'a cat']).stderr, /Blocked/)
  assert.match(helper(['image', '--out', 'x', '--name', '../up', 'a cat']).stderr, /--name/)
  const ok = helper(['image', '--out', 'x', '--count', '4', 'a cat'])
  const settings = JSON.parse(JSON.parse(ok.stdout).at(-1))
  assert.ok(settings.permissions.deny.includes('command(*)'))
})

test('Antigravity settings always deny MCP and browser tools, and other AI commands in code runs', () => {
  for (const commands of [false, true]) {
    const { permissions, allowNonWorkspaceAccess } = JSON.parse(agySettings({ commands }))
    assert.equal(allowNonWorkspaceAccess, false)
    for (const rule of ['mcp(*)', 'execute_url(*)', 'read_file(.env)']) assert.ok(permissions.deny.includes(rule), rule)
  }
  const deny = JSON.parse(agySettings({ commands: true })).permissions.deny.join(' ')
  for (const c of ['gh', 'helper', 'agy', 'push']) assert.match(deny, new RegExp(c))
})

test('Antigravity: a second run and a loop are refused before it starts', () => {
  const dataDir = join(dir, 'lock')
  mkdirSync(join(dataDir, 'agy.lock'), { recursive: true })
  assert.throws(() => runAgy({ dir, prompt: 'x', dataDir }), /already running/)
  assert.throws(() => runAgy({ dir, prompt: 'x', dataDir, runsToday: 20 }), /loop/)
})

test('Antigravity answers: refused actions, cut-off answers and errors are reported, emails hidden', () => {
  const run = o => parseAgy({ status: 0, stdout: `note\n${JSON.stringify(o)}\n`, stderr: '' })
  assert.deepEqual(run({ response: ' hi ', conversation_id: 'c', denied_actions: ['x'] }), { status: 0, answer: 'hi', denied: ['x'], conversationId: 'c', error: '' })
  assert.match(run({ response: 'half', finished_reason: 'print_timeout' }).error, /stopped early/)
  assert.match(parseAgy({ status: 3, stdout: '', stderr: 'signed in as me@example.com' }).error, /exit 3 .*<email>/)
  assert.equal(hideEmails('a.b+c@mail.example.org!'), '<email>!')
})

test('Antigravity: refusals are read from the conversation record, once each', () => {
  const line = JSON.stringify({ text: 'Permission denied for command(gh auth status). Matches user-configured deny rule.' })
  file('brain2/c9/.system_generated/logs/transcript.jsonl', `${line}\n${line}\n`)
  assert.deepEqual(refusals('c9', join(dir, 'brain2')), ['command(gh auth status)'])
  assert.deepEqual(refusals(undefined), [])
})

test('pictures: found in the conversation and its subagents, old ones skipped, nothing overwritten', () => {
  const brain = join(dir, 'brain')
  file('brain/c1/new.jpg', 'a')
  file('brain/c1/.system_generated/subagents/s1.json', '{}')
  file('brain/s1/sub.png', 'b')
  file('brain/other/not-mine.jpg', 'c')
  const found = findImages('c1', 0, brain)
  assert.equal(found.length, 2)
  assert.equal(findImages('c1', Date.now() + 60000, brain).length, 0)
  assert.deepEqual(findImages(undefined, 0, brain), [])
  file('out/cat-1.jpg', 'keep')
  const saved = copyImages(found, join(dir, 'out'), 'cat')
  assert.equal(saved.length, 2)
  assert.equal(readFileSync(join(dir, 'out', 'cat-1.jpg'), 'utf8'), 'keep')
})
