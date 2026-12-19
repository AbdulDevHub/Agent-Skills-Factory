// node --test inbox.test.mjs   (made-up home folder with its own git repos)
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'inbox.mjs')
let home

const run = (...args) => {
  const ran = spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, USERPROFILE: home, HOME: home } })
  return { ok: ran.status === 0, out: ran.stdout, err: ran.stderr }
}
const read = () => JSON.parse(readFileSync(join(home, '.claude', 'toolbox', 'upgrades.json'), 'utf8'))
const write = (path, text) => {
  mkdirSync(dirname(join(home, path)), { recursive: true })
  writeFileSync(join(home, path), text)
}
const commit = (repo, message, at = new Date(Date.now() - 60_000)) => {
  const git = (...args) =>
    spawnSync('git', ['-C', join(home, repo), '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_COMMITTER_DATE: at.toISOString(), GIT_AUTHOR_DATE: at.toISOString() },
    })
  git('init', '-q')
  git('add', '-A')
  assert.equal(git('commit', '-q', '-m', message).status, 0)
}
const item = (id, title, more = {}) => ({
  id, kind: 'rule', title, detail: `detail of ${title}`, target: 'CLAUDE.md', project: 'C:\\p', sources: ['s'], firstSeenMs: 1, lastSeenMs: 1, status: 'open', ...more,
})

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'inbox-test-'))
  write('.claude/toolbox/upgrades.json', JSON.stringify({ version: 1, nextId: 4, lastScanMs: 0, scanned: { a: 1 }, items: [item('u1', 'One'), item('u2', 'Two', { rank: 0 }), item('u3', 'Three')] }))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

test('the history shows an applied, a failed and a turned-down change, each with its reason', () => {
  assert.ok(run('applied', 'u1', 'CLAUDE.md line', 'pip kept failing', 'no pip errors').ok)
  assert.ok(run('applied', 'u2', 'hook added', 'slow lint').ok)
  assert.ok(run('failed', 'u2', 'the hook blocked every edit, removed', 'the linter needs a config').ok)
  assert.ok(run('declined', 'u3', 'too noisy for me').ok)
  const { out } = run('history')
  assert.match(out, /u1 · [\d-]+ · One\n  did: CLAUDE.md line\n  because: pip kept failing\n  expected: no pip errors/)
  assert.match(out, /u2 · [\d-]+ · FAILED · Two\n  did: hook added\n  because: slow lint\n  what happened: the hook blocked every edit, removed\n  why it failed: the linter needs a config/)
  assert.match(out, /u3 · [\d-]+ · TURNED DOWN · Three\n  idea: detail of Three\n  why not: too noisy for me/)
  assert.match(out, /3 of 3 entries/)
  // Tried again and it held: the first failure stays on record.
  run('applied', 'u2', 'hook with a config')
  assert.match(run('history', 'two').out, /did: hook with a config\n.*\n  failed before: the hook blocked every edit, removed/)
  run('failed', 'u2', 'the hook blocked every edit, removed', 'the linter needs a config')
  // Words also match the reasons.
  assert.match(run('history', 'linter').out, /1 of 1 entries/)
  assert.match(run('history', 'noisy').out, /Three/)
  assert.deepEqual(read().items.map(i => [i.status, i.declined, i.rank]), [['applied', undefined, undefined], ['failed', undefined, undefined], ['dropped', true, undefined]])
})

test('a failure without a reason, and a refusal of the wrong thing, are refused', () => {
  assert.equal(run('failed', 'u1', 'it broke').ok, false)
  assert.equal(run('failed', 'u9', 'it broke', 'why').ok, false)
  run('applied', 'u1', 'done')
  assert.equal(run('declined', 'u1', 'no').ok, false)
  assert.deepEqual(read().items.map(i => i.status), ['applied', 'open', 'open'])
  // Dropped by /upgrade itself is not the user saying no.
  run('dropped', 'u2', 'already covered')
  assert.equal(read().items[1].declined, undefined)
  assert.doesNotMatch(run('history').out, /Two/)
})

test('history cannot be erased by dropping it, and a group row cannot fail', () => {
  write('.claude/toolbox/upgrades.json', JSON.stringify({ version: 1, nextId: 5, lastScanMs: 0, scanned: {}, items: [item('u1', 'One'), item('u2', 'Two'), item('u3', 'Three'), item('u4', 'Digest', { kind: 'digest' })] }))
  run('failed', 'u1', 'it broke', 'wrong idea')
  run('declined', 'u2', 'no thanks')
  run('applied', 'u3', 'done')
  for (const id of ['u1', 'u2', 'u3']) assert.equal(run('dropped', id, 'tidy').ok, false)
  assert.match(run('history').out, /3 of 3 entries/)
  assert.equal(run('failed', 'u4', 'it broke', 'why').ok, false)
  assert.ok(run('dropped', 'u4', 'read').ok)
})

test('changes made outside the Toolbox are listed once, then recorded', () => {
  write('.claude/hooks/guard.mjs', 'a\nb\nc\n')
  commit('.claude', '🔧 chore: Save setup changes', new Date(Date.now() - 3 * 86_400_000))
  write('.claude/WORKFLOW.md', 'x\n')
  write('.claude/projects/p/memory/note.md', 'private\n')
  write('.claude/toolbox/upgrades.json', JSON.stringify(read()))
  commit('.claude', '✨ feat: Move to the new model')
  write('.agents/skills/a/SKILL.md', 'x\n')
  commit('.agents', 'add a skill')
  assert.match(run('history').out, /3 setup commits since .* run `outside`/)

  const { out } = run('outside')
  assert.match(out, /\+3 -0 {2}hooks\/guard\.mjs/)
  assert.match(out, /"✨ feat: Move to the new model"/)
  assert.match(out, /~\/\.agents · 1 commits/)
  // The automatic save's own words say nothing; memories and the inbox are not setup.
  assert.doesNotMatch(out, /Save setup changes|note\.md|upgrades\.json/)

  const made = run('record', JSON.stringify({ kind: 'rule', title: 'Moved to the new model', target: 'WORKFLOW.md', did: 'routing rewritten', because: 'new model came out', date: '2026-12-19' }))
  assert.ok(made.ok, made.err)
  const at = /outside done (\S+)/.exec(out)[1]
  assert.ok(run('outside', 'done', at).ok)
  assert.match(run('history').out, /u4 · 2026-12-19 · outside the Toolbox · Moved to the new model\n  did: routing rewritten\n  because: new model came out/)
  assert.doesNotMatch(run('history').out, /setup commits/)
  assert.match(run('outside').out, /No setup commits since/)
  assert.deepEqual(read().scanned, { a: 1 })
})

test('a wrong record or time changes nothing', () => {
  assert.equal(run('record', '{"title":"x","kind":"rule","did":"y"}').ok, false)
  assert.equal(run('record', '{"title":"x","kind":"wish","did":"y","because":"z"}').ok, false)
  assert.equal(run('outside', 'done', 'soon').ok, false)
  assert.equal(run('outside', 'done', '2999-01-01T00:00:00Z').ok, false)
  assert.equal(read().items.length, 3)
  assert.equal(read().outsideMs, undefined)
  // No repos at all still answers.
  assert.match(run('outside').out, /No setup commits since/)
})
