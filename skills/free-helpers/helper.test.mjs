// save-setup: fake keys (every key in here is made up)
// node --test helper.test.mjs    runs offline: no helper is started and no allowance is spent.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { actions, between, conversationsSince, dropPoints, isOwn, savePoint, split, startWatch, summarise, undoCommand } from './changes.mjs'
import { agyIds, codexIds, grokIds, modelChanges, TESTS } from './models.mjs'
import { agyArgs, agySettings, copyImages, findImages, hideEmails, parseAgy, refusals, runAgy, writeDenies } from './vendors.mjs'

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

test('a call leaves a start and an end line, also when it fails, and never its prompt', () => {
  const data = join(dir, 'live-data')
  // an empty PATH, so there is no Codex to start: the call fails after it began
  const pathKey = Object.keys(process.env).find(k => /^path$/i.test(k))
  const r = helper(['ask', '--codex', 'SECRET_PROMPT'], { HELPER_DRY_RUN: '', HELPER_DATA: data, [pathKey]: dir, CLAUDE_CODE_SESSION_ID: 'sess-1' })
  assert.notEqual(r.status, 0)
  const text = readFileSync(join(data, 'live.jsonl'), 'utf8')
  const [start, end, ...more] = text.trim().split('\n').map(l => JSON.parse(l))
  assert.equal(more.length, 0)
  assert.deepEqual([start.event, start.ai, start.cmd, start.session, typeof start.pid], ['start', 'chatgpt', 'ask', 'sess-1', 'number'])
  assert.deepEqual([end.event, end.id], ['end', start.id])
  assert.ok(!text.includes('SECRET_PROMPT'))
  // a dry run starts nothing, so it leaves no line
  const dry = join(dir, 'dry-data')
  assert.equal(helper(['ask', '--codex', 'hi'], { HELPER_DATA: dry }).status, 0)
  assert.ok(!existsSync(join(dry, 'live.jsonl')))
})

test('the free hub models still refuse course work', () => {
  const r = helper(['ask', '--file', file('csc101/a1.md', 'homework'), 'hi'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /Blocked/)
})

test('only one helper at a time, and a valid model name', () => {
  assert.match(helper(['ask', '--agy', '--grok', 'hi']).stderr, /pick one/)
  assert.match(helper(['ask', '--codex', '--model', 'a & calc', 'hi']).stderr, /invalid --model/)
})

test('image: refuses a blocked reference, a bad name and too many pictures', () => {
  assert.match(helper(['image', '--out', 'x', '--ref', '.env', 'a cat']).stderr, /Blocked/)
  assert.match(helper(['image', '--out', 'x', '--name', '../up', 'a cat']).stderr, /--name/)
  assert.equal(helper(['image', '--out', 'x', '--count', '4', 'a cat']).status, 0)
  assert.equal(helper(['image', '--out', 'x', '--count', '5', 'a cat']).status, 1)
})

test('image: the owner\'s picture rules block a prompt, travel with it, and stop everything when broken', () => {
  const rules = text => ({ HELPER_DATA: dirname(join(dir, file(`rules-${text.length}/picture-rules.mjs`, text))) })
  const env = rules("export const RULES = 'NO CATS RULE'\nexport const HINT = 'use a chair'\nexport const problems = t => t.match(/cat/g) ?? []")
  const refused = helper(['image', '--out', 'x', 'a cat'], env)
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /don't allow: cat.*use a chair/)
  assert.match(helper(['image', '--out', 'x', 'a chair'], env).stdout, /a chair.*NO CATS RULE/s)
  assert.match(helper(['image', '--print', 'a chair'], env).stdout, /^a chair\s+NO CATS RULE/)
  assert.equal(helper(['image', '--print', 'a cat'], env).status, 1)
  assert.equal(helper(['image', '--out', 'x', 'a chair'], rules('export const = broken')).status, 1)
})

test('image: a reference must really be a picture', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d', 'hex')
  writeFileSync(join(dir, 'real.png'), png)
  assert.equal(helper(['image', '--out', 'x', '--ref', 'real.png', 'a cat']).status, 0)
  for (const f of [file('auth.json', '{"token": "x"}'), file('fake.png', 'token = x')]) {
    const r = helper(['image', '--out', 'x', '--ref', f, 'a cat'])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /not a JPG/)
  }
})

test('ask --out never replaces a file', () => {
  const r = helper(['ask', '--codex', '--out', file('mine.md', 'keep'), 'hi'])
  assert.match(r.stderr, /already exists/)
  assert.equal(readFileSync(join(dir, 'mine.md'), 'utf8'), 'keep')
})

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd, encoding: 'utf8' })
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}
const project = (name, crlf = 'false') => {
  const root = join(dir, name)
  mkdirSync(root, { recursive: true })
  git(root, 'init', '-q')
  git(root, 'config', 'core.autocrlf', crlf)
  writeFileSync(join(root, '.gitignore'), 'build/\n')
  writeFileSync(join(root, 'a.txt'), 'one\r\ntwo\r\n')
  writeFileSync(join(root, 'gone.txt'), 'bye\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-qm', 'base')
  return root
}

test('Antigravity coding jobs: commands and all files are open, MCP tools and key files stay shut', () => {
  const s = JSON.parse(agySettings(dir, true))
  assert.equal(s.allowNonWorkspaceAccess, true)
  assert.ok(!s.permissions.deny.some(r => /^(command|write_file)\(/.test(r)))
  for (const rule of ['mcp(*)', 'execute_url(*)', 'read_file(.env)', 'read_file(.env.*)']) assert.ok(s.permissions.deny.includes(rule), rule)
  assert.ok(s.permissions.deny.some(r => /read_file\(\/.*\/\.ssh\)/.test(r)))
  assert.ok(!agyArgs({ full: true }).includes('--sandbox') && agyArgs({}).includes('--sandbox'))
  const root = project('dry')
  const ok = spawnSync(process.execPath, [HELPER, 'code', '--agy', 'hi'], { cwd: root, encoding: 'utf8', env: { ...process.env, HELPER_DRY_RUN: '1', HELPER_TEST: '1', HELPER_DATA: join(dir, 'data') } })
  assert.equal(ok.status, 0, ok.stderr)
  assert.equal(git(root, 'for-each-ref', 'refs/helper'), '')
  writeFileSync(join(root, 'new.txt'), 'password: "hunter2hunter2"')
  const bad = spawnSync(process.execPath, [HELPER, 'code', '--agy', 'hi'], { cwd: root, encoding: 'utf8', env: { ...process.env, HELPER_DRY_RUN: '1', HELPER_TEST: '1', HELPER_DATA: join(dir, 'data') } })
  assert.match(bad.stderr, /hard-coded secret/)
})

// Runs the exact command that is printed, from a subfolder.
const undo = (root, d) => {
  const f = join(dir, 'undo.diff')
  writeFileSync(f, d.diff)
  mkdirSync(join(root, 'some', 'where'), { recursive: true })
  const r = spawnSync(undoCommand(root, f), { cwd: join(root, 'some', 'where'), shell: true, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
}
for (const crlf of ['false', 'true']) {
  test(`undo point (autocrlf ${crlf}): uncommitted work survives, and every byte comes back`, () => {
    const root = project(`undo-${crlf}`, crlf)
    const mine = {
      'a.txt': Buffer.from('one\r\nMINE\r\n'), 'untracked.sh': Buffer.from('mine\ntoo\n'), 'latin.txt': Buffer.from([0x63, 0x61, 0x66, 0xe9, 10]),
      'doc.rtf': Buffer.from('{\\rtf1 mine}\n'), 'paper.pdf': Buffer.from('%PDF-1.4\nmine\n'), 'gone.txt': Buffer.from('bye\n'),
    }
    for (const [f, b] of Object.entries(mine)) writeFileSync(join(root, f), b)
    writeFileSync(join(root, 'staged.txt'), 'staged\n')
    git(root, 'add', 'staged.txt')
    const status = git(root, 'status', '--porcelain')
    const before = savePoint(root, 'x-before')
    assert.equal(git(root, 'status', '--porcelain'), status, 'saving must not touch the tree or what is staged')
    // The helper changes, deletes, adds and even commits.
    for (const f of Object.keys(mine)) writeFileSync(join(root, f), 'THEIRS é\n')
    writeFileSync(join(root, 'picture.bin'), Buffer.from([0, 1, 2, 255]))
    rmSync(join(root, 'gone.txt'))
    git(root, 'add', '-A')
    git(root, 'commit', '-qm', 'theirs')
    const d = between(root, before, savePoint(root, 'x-after', before))
    assert.deepEqual(d.names.sort(), [...Object.keys(mine), 'picture.bin'].sort())
    assert.match(d.commits, /theirs/)
    undo(root, d)
    for (const [f, b] of Object.entries(mine)) assert.deepEqual(readFileSync(join(root, f)), b, f)
    assert.ok(!existsSync(join(root, 'picture.bin')))
    dropPoints(root, 'x')
    assert.equal(git(root, 'for-each-ref', 'refs/helper'), '')
  })
}

test('undo point: a changed .gitignore can\'t make the undo delete ignored files, or lose files', () => {
  const root = project('ignores')
  writeFileSync(join(root, '.gitignore'), 'build/\nlocal.db\n')
  writeFileSync(join(root, 'local.db'), 'precious')
  mkdirSync(join(root, 'build'))
  mkdirSync(join(root, 'out'))
  writeFileSync(join(root, 'build', 'b.js'), 'built')
  writeFileSync(join(root, 'out', 'f.txt'), 'mine')
  const before = savePoint(root, 'g-before')
  writeFileSync(join(root, '.gitignore'), 'out/\n')
  writeFileSync(join(root, 'local.db'), 'precious, changed')
  const d = between(root, before, savePoint(root, 'g-after', before))
  assert.deepEqual(d.names, ['.gitignore'])
  undo(root, d)
  assert.equal(readFileSync(join(root, 'local.db'), 'utf8'), 'precious, changed')
  assert.ok(existsSync(join(root, 'build', 'b.js')) && existsSync(join(root, 'out', 'f.txt')))
})

test('undo point: a folder git can\'t read is named, and the rest still counts', () => {
  const root = project('odd')
  const before = savePoint(root, 'o-before')
  mkdirSync(join(root, 'inner'))
  git(join(root, 'inner'), 'init', '-q')
  writeFileSync(join(root, 'z.txt'), 'new')
  const after = savePoint(root, 'o-after', before)
  assert.deepEqual(between(root, before, after).names, ['z.txt'])
  assert.match(after.skipped.join(), /inner/)
})

test('undo point: a project with no commit yet', () => {
  const root = join(dir, 'fresh')
  mkdirSync(root)
  git(root, 'init', '-q')
  const before = savePoint(root, 'y-before')
  writeFileSync(join(root, 'n.txt'), 'x')
  assert.deepEqual(between(root, before, savePoint(root, 'y-after', before)).names, ['n.txt'])
})

test('cleaning up a job never deletes a project, whatever its record says', () => {
  const root = project('precious')
  savePoint(root, 'c-1-before')
  const data = join(dir, 'clean-data')
  for (const [id, meta] of [['c-1', { agy: true, dir: null }], ['c-2', { agy: true, dir: root }], ['c-3', { dir: join(data, 'runs') }]]) {
    mkdirSync(join(data, 'runs'), { recursive: true })
    writeFileSync(join(data, 'runs', `${id}.json`), JSON.stringify({ id, root, startedMs: 0, ...meta }))
    const r = helper(['code', '--clean', id], { HELPER_DATA: data })
    assert.equal(r.status, 0, r.stderr)
  }
  assert.ok(existsSync(join(root, 'a.txt')) && existsSync(join(data, 'runs', 'c-1.json')))
  assert.equal(git(root, 'for-each-ref', 'refs/helper'), '')
})

test('change report: new, changed, deleted and moved files are all found, and nothing else', () => {
  const at = join(dir, 'pc')
  for (const f of ['same.txt', 'edit.txt', 'delete.txt', 'move.txt', 'sub/deep/back-dated.txt', 'skipped/x.txt', 'node_modules/p/x.js']) file(`pc/${f}`, 'start')
  symlinkSync(at, join(at, 'sub', 'loop'), 'junction')
  file('pc/app/.env', 'x')
  file('pc/app/.env.example', 'x')
  const { changes: done, envFiles } = startWatch({ roots: [at], skip: [join(at, 'skipped')], skipNames: ['node_modules'] })
  assert.deepEqual(envFiles, [join(at, 'app', '.env')])
  assert.ok(JSON.parse(agySettings(dir, true, envFiles)).permissions.deny.some(r => /^read_file\(\/.*\/pc\/app\/\.env\)$/.test(r)))
  writeFileSync(join(at, 'edit.txt'), 'changed')
  rmSync(join(at, 'delete.txt'))
  renameSync(join(at, 'move.txt'), join(at, 'moved.txt'))
  writeFileSync(join(at, 'sub/deep/back-dated.txt'), 'longer than before')
  utimesSync(join(at, 'sub/deep/back-dated.txt'), 1, 1)
  writeFileSync(join(at, 'sub', 'ünï [x].txt'), 'new')
  writeFileSync(join(at, 'skipped', 'y.txt'), 'new')
  assert.deepEqual(done().map(c => `${c.kind} ${c.path.slice(at.length + 1).replace(/\\/g, '/')}`).sort(), ['A moved.txt', 'A sub/ünï [x].txt', 'D delete.txt', 'D move.txt', 'M edit.txt', 'M sub/deep/back-dated.txt'])
})

test('change report: program noise is left out, real settings are not', () => {
  const own = p => isOwn(p, 'C:\\Users\\x')
  for (const p of ['C:\\Users\\x\\.claude\\projects\\p\\1.jsonl', 'C:\\Users\\x\\.gemini\\antigravity-cli\\brain\\1\\a.md', 'C:\\p\\.git\\objects\\ab\\cd']) assert.ok(own(p), p)
  for (const p of ['.claude\\settings.json', '.claude\\projects\\p\\memory\\MEMORY.md', '.gemini\\antigravity-cli\\settings.json', '.gemini\\antigravity-cli\\builtin\\skills\\a.md', '.gemini\\antigravity-ide\\mcp_config.json', '.claude\\helpers\\blocklist.txt', 'code\\.claude\\cache\\x']) assert.ok(!own(`C:\\Users\\x\\${p}`), p)
  assert.ok(!own('C:\\p\\.git\\HEAD'))
})

test('change report: ignored files in the project and files outside it are told apart, big folders are one line', () => {
  const c = (kind, path) => ({ kind, path })
  const many = Array.from({ length: 9 }, (_, i) => c('A', `C:\\out\\f${i}`))
  const { ignored, repo, outside } = split([c('M', 'C:\\p\\.git\\index'), c('A', 'C:\\p\\.git\\hooks\\pre-commit'), c('M', 'C:\\p\\a.txt'), c('A', 'C:\\p\\build\\b.js'), c('M', 'C:\\p\\.git\\HEAD'), c('M', 'C:\\p2\\c.txt'), c('M', 'C:\\p2\\.git\\HEAD'), ...many], 'C:/p', ['a.txt'])
  assert.deepEqual(ignored.map(x => x.path), ['C:\\p\\build\\b.js'])
  assert.deepEqual(repo.map(x => x.path), ['C:\\p\\.git\\hooks\\pre-commit', 'C:\\p\\.git\\HEAD'])
  assert.deepEqual(summarise(outside, ['c:/p2/C.txt']), ['changed: C:/p2/c.txt (its file tool)', 'C:/p2/.git/: 1 changed', 'C:/out/: 9 new'])
})

test('change report: commands and written files come from its record, its subagents\' too', () => {
  const brain = join(dir, 'brain3')
  const call = (name, args) => `${JSON.stringify({ tool_calls: [{ name, args }] })}\n`
  file('brain3/m/.system_generated/logs/transcript.jsonl', `${call('run_command', { CommandLine: '"npm test"' })}broken\n${call('read_file', { Path: '"C:\\\\r.txt"' })}`)
  file('brain3/m/.system_generated/subagents/s.json', '{}')
  file('brain3/s/.system_generated/logs/transcript.jsonl', `${call('edit_file', { Path: '"C:\\\\w.txt"' })}${call('run_command', { CommandLine: 'git push' })}`)
  const did = actions('m', brain)
  assert.deepEqual([did.commands, did.wrote, did.records.length], [['npm test', 'git push'], ['C:\\w.txt'], 2])
  assert.deepEqual(actions(undefined, brain).records, [])
  assert.equal(actions(conversationsSince(brain, 0), brain).commands.length, 2)
  assert.deepEqual(conversationsSince(brain, Date.now() + 60000), [])
  file('brain3/m/.system_generated/logs/transcript_full.jsonl', call('run_command', { CommandLine: 'the whole command' }))
  assert.ok(actions('m', brain).commands.includes('the whole command'))
})

test('Antigravity settings for questions and pictures deny MCP and browser tools, every command, and secret files', () => {
  const { permissions, allowNonWorkspaceAccess } = JSON.parse(agySettings(dir))
  assert.equal(allowNonWorkspaceAccess, false)
  for (const rule of ['mcp(*)', 'execute_url(*)', 'command(*)', 'read_file(.env)']) assert.ok(permissions.deny.includes(rule), rule)
  assert.ok(permissions.deny.some(r => /read_file\(\/.*\/\.ssh\)/.test(r)))
  assert.deepEqual(permissions.allow, ['read_url(*)'])
  const copy = join(dir, 'runs', 'mine')
  mkdirSync(copy, { recursive: true })
  file('runs/other/a.txt', 'x')
  const mine = `write_file(${copy.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')})`
  assert.ok(writeDenies(copy).some(r => r.endsWith('/.gemini/antigravity-cli/settings.json)')))
  assert.ok(!writeDenies(copy).some(r => /\.gemini(\/antigravity-cli(\/brain)?)?\)$/.test(r)))
  symlinkSync(dir, join(dir, 'runs', 'link-to-parent'), 'junction')
  const rules = writeDenies(copy)
  assert.ok(!rules.some(r => /link-to-parent|Documents and Settings/.test(r)))
  assert.ok(rules.includes(mine.replace(/mine\)$/, 'other)')))
  assert.ok(rules.some(r => r.endsWith('/.ssh)') || r.endsWith('/.claude)')))
  // Neither the copy, nor a folder it sits in, may be denied.
  assert.ok(!rules.some(r => mine.startsWith(r.slice(0, -1) + '/') || r === mine))
})

test('Antigravity coding jobs: one that may not run leaves no save point, report or log entry', () => {
  const root = project('busy')
  const data = join(dir, 'busy-data')
  mkdirSync(data)
  writeFileSync(join(data, 'agy.lock'), String(process.pid))
  const r = spawnSync(process.execPath, [HELPER, 'code', '--agy', 'hi'], { cwd: root, encoding: 'utf8', env: { ...process.env, HELPER_TEST: '1', HELPER_DATA: data } })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /already running/)
  assert.equal(r.stdout, '')
  assert.equal(git(root, 'for-each-ref', 'refs/helper'), '')
  assert.ok(!existsSync(join(data, 'log.jsonl')) && existsSync(join(data, 'agy.lock')))
})

test('Antigravity: a second run and a loop are refused before it starts', () => {
  const dataDir = join(dir, 'lock')
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(join(dataDir, 'agy.lock'), String(process.pid))
  assert.throws(() => runAgy({ dir, prompt: 'x', dataDir }), /already running/)
  assert.throws(() => runAgy({ dir, prompt: 'x', dataDir, runsToday: 20 }), /loop/)
  assert.ok(existsSync(join(dataDir, 'agy.lock')))
  writeFileSync(join(dataDir, 'agy.lock'), '')
  assert.throws(() => runAgy({ dir, prompt: 'x', dataDir }), /already running/)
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

test('models: new ones and ones in use that are gone are named; a first look or a failed one says nothing', () => {
  const before = { hub: ['a', 'b'], agy: ['x'] }
  const inUse = { hub: ['b'], agy: ['x'], grok: ['g1'] }
  assert.deepEqual(modelChanges({ hub: ['a', 'c', 'tts-1', 'auto'], agy: ['x', 'y'] }, before, inUse), ['Free hub: in use but gone: b', 'Free hub: new: c', 'Antigravity: new: y'])
  assert.deepEqual(modelChanges({ hub: ['a', 'b'], agy: [], grok: ['g1'], codex: ['new'] }, before, inUse), [])
  assert.deepEqual(agyIds('Fetching available models...\ngemini-x-high\tGemini X (High)\n'), ['gemini-x-high'])
  assert.deepEqual(grokIds('Default model: g-2\n\nAvailable models:\n  * g-2 (default)\n  - g-1\n'), ['g-2', 'g-1'])
  assert.deepEqual(codexIds({ models: [{ slug: 'm', visibility: 'list' }, { slug: 'h', visibility: 'hide' }] }), ['m'])
})

test('models --check --all: one inbox row, not repeated while it waits, and nothing lost meanwhile', () => {
  const data = join(dir, 'models-data')
  mkdirSync(data, { recursive: true })
  const rows = join(data, 'rows.json')
  writeFileSync(rows, '[]')
  const inbox = join(data, 'inbox.mjs')
  writeFileSync(inbox, `import { readFileSync, writeFileSync } from 'node:fs'
const f = ${JSON.stringify(rows)}, [cmd, json] = process.argv.slice(2), now = JSON.parse(readFileSync(f, 'utf8'))
if (cmd === 'show') console.log(JSON.stringify(now)); else writeFileSync(f, JSON.stringify([...now, ...JSON.parse(json)]))`)
  // An address where no hub answers and no app to start, so only the planted lists are read.
  writeFileSync(join(data, 'config.json'), JSON.stringify({ hubUrl: 'http://127.0.0.1:9/v1', hubKey: 'k', hubApp: join(data, 'none.exe'), aliases: { smart: 'b', fast: 'b', gemini: 'b' } }))
  const check = models => helper(['models', '--check', '--all', '--quiet'], { HELPER_DATA: data, HELPER_INBOX: inbox, HELPER_MODELS: JSON.stringify(models) })
  const titles = () => JSON.parse(readFileSync(rows, 'utf8'))
  assert.equal(check({ hub: ['a', 'b'] }).stdout.trim(), '')
  assert.equal(titles().length, 0)
  assert.match(check({ hub: ['a', 'b', 'c'] }).stdout, /changed/)
  assert.match(titles()[0].detail, /new: c/)
  assert.match(check({ hub: ['a', 'b', 'c', 'd'] }).stdout, /still waiting/)
  assert.equal(titles().length, 1)
  writeFileSync(rows, '[]') // handled
  assert.match(check({ hub: ['a', 'b', 'c', 'd'] }).stdout, /changed/)
  assert.match(titles()[0].detail, /new: d$/)
  // One in use that is gone is named once, and again only if it came back and left again.
  for (const [list, said] of [[['a'], /changed/], [['a'], /^\s*$/], [['a', 'b'], /^\s*$/], [['a'], /changed/]]) {
    writeFileSync(rows, '[]')
    assert.match(check({ hub: list }).stdout, said)
  }
  // A list that came back short once: its models are not new when they return.
  writeFileSync(rows, '[]')
  check({ hub: ['b'] })
  writeFileSync(rows, '[]')
  assert.match(check({ hub: ['a', 'b', 'c', 'd'] }).stdout, /^\s*$/)
  // Many new ones: the row fits the inbox's limits and the whole list is kept.
  const many = Array.from({ length: 40 }, (_, i) => `model-number-${i}`)
  check({ hub: ['a', 'b', ...many] })
  assert.equal(titles()[0].title, 'Update the Helper Models: model-number-0 +39')
  assert.ok(titles()[0].detail.length <= 300)
  assert.match(JSON.parse(readFileSync(join(data, 'state.json'), 'utf8')).changes[0], /model-number-39$/)
  // A helper that can't be read is named; a failed add is reported and tried again.
  assert.match(check({ agy: ['x'] }).stdout, /couldn't read the models of Free hub/)
  writeFileSync(rows, 'broken')
  assert.notEqual(check({ hub: ['b', 'later'] }).status, 0)
  writeFileSync(rows, '[]')
  assert.match(check({ hub: ['b', 'later'] }).stdout, /changed/)
})

test('models: the fixed test questions accept the right answer only', () => {
  assert.ok(TESTS.sum.ok('20-12-5+2.5\n$5.50') && !TESTS.sum.ok('15.50'))
  assert.ok(TESTS.code.ok('`1-10-2-3-4 3`\n\nbecause') && !TESTS.code.ok('1-10-2-3-4-4'))
  assert.ok(TESTS.json.ok('["bug","idea","praise","idea","bug"]') && !TESTS.json.ok('bug, idea'))
})
