// Reads and updates the Upgrades inbox (~/.claude/toolbox/upgrades.json) that the Toolbox mod shows.
//   node inbox.mjs show u3 u7                     print those items as JSON
//   node inbox.mjs applied u3 "what was written where" "the problem behind it" "what it should lead to"
//   node inbox.mjs failed u3 "what happened" "why"       tried and didn't work, or undone later
//   node inbox.mjs declined u3 "why"             the user turned it down: never suggested again
//   node inbox.mjs dropped u3 "why it is no longer needed"
//   node inbox.mjs history [words]               past changes, failures and refusals, newest first; every word must match
//   node inbox.mjs outside                       setup commits not checked yet, to find big changes made outside the Toolbox
//   node inbox.mjs record '<json>'               put such a change in the history: {title,kind,target,did,because,expected,date}
//   node inbox.mjs outside done <time>           mark the commits up to then as checked (the time `outside` printed)
//   node inbox.mjs add '<json array>' [project]  add items: [{kind,title,detail,target}]
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const FILE = join(homedir(), '.claude', 'toolbox', 'upgrades.json')
const KINDS = ['rule', 'memory', 'permission', 'hook', 'skill', 'skill-tweak', 'agent', 'mod', 'boost', 'escalate']
const DAY = 86_400_000
// Rows the Toolbox rebuilds itself: many finds, chats, notes or memories in one.
const isGroup = item => ['digest', 'chats', 'studio', 'memories'].includes(item.kind)
// The setup's repos. Saved automatically after each reply: the first two by hooks/save-setup.mjs, the skills by sync-skills.ps1.
const REPOS = [join('.claude'), join('.claude', 'agents', 'studio'), join('.agents')]
// Not setup: the inbox itself, and what Claude remembers about projects.
const isNoise = file => file.startsWith('toolbox/') || file.startsWith('projects/')

const load = () =>
  existsSync(FILE)
    ? JSON.parse(readFileSync(FILE, 'utf8'))
    : { version: 1, nextId: 1, lastScanMs: 0, scanned: {}, items: [] }

// Write a temp file and rename it over, so the Toolbox mod never reads half a file.
const save = inbox => {
  mkdirSync(dirname(FILE), { recursive: true })
  const tmp = `${FILE}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(inbox, null, 2)}\n`)
  renameSync(tmp, FILE)
}

const day = ms => new Date(ms ?? 0).toLocaleDateString('en-CA')
const find = id => {
  const item = inbox.items.find(i => i.id === id)
  if (!item) throw new Error(`${id} is not in the inbox`)
  return item
}

// Setup commits newer than `since`, per repo; a repo that git can't read is named instead.
const commitsSince = from => {
  // Git's times have no milliseconds: better to list a commit twice than to miss one.
  const since = Math.floor(from / 1000) * 1000

  return REPOS.filter(repo => existsSync(join(homedir(), repo, '.git'))).map(repo => {
    const args = ['-C', join(homedir(), repo), '-c', 'core.quotepath=off', 'log', '--no-merges', '--no-renames', '--numstat', '--format=%x01%ct%x02%s']
    const ran = spawnSync('git', [...args, `--since=${new Date(since - 1000).toISOString()}`], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
    if (ran.status !== 0) return { repo, problem: (ran.stderr || 'git did not run').trim().split('\n')[0], commits: [] }
    const commits = ran.stdout.split('\x01').slice(1).map(text => {
      const [head, ...rows] = text.split('\n')
      const [at, subject] = head.split('\x02')
      const files = rows.filter(Boolean).map(row => {
        const [plus, minus, ...name] = row.split('\t')
        return { file: name.join('\t'), plus: Number(plus) || 0, minus: Number(minus) || 0 }
      })
      return { ms: Number(at) * 1000, subject, files: files.filter(f => !isNoise(f.file)) }
    })
    return { repo, commits: commits.filter(c => c.ms >= since && c.files.length) }
  })
}
const outsideFrom = () => inbox.outsideMs ?? Date.now() - 30 * DAY

const [cmd, ...args] = process.argv.slice(2)
const inbox = load()

if (cmd === 'show') {
  const items = args.length ? inbox.items.filter(i => args.includes(i.id)) : inbox.items.filter(i => i.status === 'open')
  const missing = args.filter(id => !inbox.items.some(i => i.id === id))
  console.log(JSON.stringify(items, null, 2))
  if (missing.length) console.error(`Not in the inbox: ${missing.join(', ')}`)
} else if (cmd === 'applied' || cmd === 'dropped') {
  const [id, note = '', cause = '', expected = ''] = args
  const item = find(id)
  if (cmd === 'applied' && item.kind === 'studio') throw new Error(`${id} follows its notes: mark each note with note.ts --sorted instead`)
  // Dropped items are forgotten after 30 days, so one that is already history may not become one.
  if (cmd === 'dropped' && item.status !== 'open' && item.status !== 'snoozed') throw new Error(`${id} is already ${item.declined ? 'turned down' : item.status}${item.status === 'applied' ? ': use failed if it was undone' : ''}`)
  item.status = cmd
  delete item.rank
  if (cmd === 'applied') {
    item.appliedMs = Date.now()
    delete item.declined
    item.appliedNote = note
    if (cause) item.cause = cause
    if (expected) item.expected = expected
  } else {
    // The mod forgets a dropped item 30 days after droppedMs.
    item.droppedMs = Date.now()
    item.dropReason = note || 'not needed'
  }
  save(inbox)
  console.log(`${id} → ${cmd}`)
} else if (cmd === 'failed') {
  const [id, what = '', why = ''] = args
  if (!what.trim() || !why.trim()) throw new Error('say what happened and why: failed u3 "what happened" "why"')
  const item = find(id)
  if (isGroup(item)) throw new Error(`${id} groups many finds: use dropped`)
  Object.assign(item, { status: 'failed', failedMs: Date.now(), failedNote: what, failedWhy: why })
  delete item.rank
  save(inbox)
  console.log(`${id} → failed`)
} else if (cmd === 'declined') {
  const [id, why = ''] = args
  const item = find(id)
  if (isGroup(item)) throw new Error(`${id} groups many finds: use dropped`)
  if (item.status === 'applied') throw new Error(`${id} was applied: use failed if it was undone`)
  Object.assign(item, { status: 'dropped', declined: true, droppedMs: Date.now(), dropReason: why || 'turned down' })
  delete item.rank
  save(inbox)
  console.log(`${id} → turned down`)
} else if (cmd === 'history') {
  const words = args.join(' ').toLowerCase().split(/\s+/).filter(Boolean)
  const when = i => (i.status === 'failed' ? i.failedMs : i.status === 'applied' ? i.appliedMs : i.droppedMs) ?? 0
  const past = inbox.items
    .filter(i => (i.status === 'applied' || i.status === 'failed' || i.declined) && !isGroup(i))
    .filter(i => {
      const text = [i.title, i.target, i.detail, i.appliedNote, i.cause, i.expected, i.failedNote, i.failedWhy, i.declined && i.dropReason].join(' ').toLowerCase()
      return words.every(w => text.includes(w))
    })
    .sort((a, b) => when(b) - when(a))
  for (const i of past.slice(0, 20)) {
    const label = i.status === 'failed' ? 'FAILED · ' : i.declined ? 'TURNED DOWN · ' : i.outside ? 'outside the Toolbox · ' : ''
    console.log(`${i.id} · ${day(when(i))} · ${label}${i.title}`)
    if (i.declined) {
      console.log(`  idea: ${i.detail.replace(/\s+/g, ' ').slice(0, 200)}`)
      console.log(`  why not: ${i.dropReason || '-'}`)
      continue
    }
    if (i.appliedNote || i.status === 'applied') console.log(`  did: ${i.appliedNote || '-'}`)
    if (i.cause) console.log(`  because: ${i.cause}`)
    if (i.expected) console.log(`  expected: ${i.expected}`)
    // Also on a change that failed once and was applied again.
    if (i.failedNote) {
      console.log(`  ${i.status === 'failed' ? 'what happened' : 'failed before'}: ${i.failedNote}`)
      console.log(`  why it failed: ${i.failedWhy}`)
    }
    if (i.status === 'failed') continue
    const back = inbox.items.find(o => o.escalates === i.id && o.status !== 'dropped')
    if (i.kind !== 'boost') console.log(`  since then: ${back ? `the problem came back (${back.id}, ${back.status})` : 'not reported again by a scan (not checked on its own)'}`)
  }
  console.log(past.length ? `${Math.min(past.length, 20)} of ${past.length} entries` : 'No past change matches.')
  const waiting = commitsSince(outsideFrom()).flatMap(r => r.commits).length
  if (waiting) console.log(`${waiting} setup commits since ${day(outsideFrom())} are not checked for outside changes: run \`outside\`.`)
} else if (cmd === 'outside' && args[0] === 'done') {
  const ms = Date.parse(args[1] ?? '')
  if (!(ms > 0 && ms <= Date.now())) throw new Error('give the time that `outside` printed')
  inbox.outsideMs = ms
  save(inbox)
  console.log(`Checked up to ${args[1]}`)
} else if (cmd === 'outside') {
  const now = new Date().toISOString()
  const repos = commitsSince(outsideFrom())
  for (const { repo, problem, commits } of repos) {
    if (problem) console.log(`${repo}: could not be read (${problem})`)
    for (const date of [...new Set(commits.map(c => day(c.ms)))]) {
      const those = commits.filter(c => day(c.ms) === date)
      const files = new Map()
      for (const f of those.flatMap(c => c.files)) {
        const sum = files.get(f.file) ?? { plus: 0, minus: 0 }
        files.set(f.file, { plus: sum.plus + f.plus, minus: sum.minus + f.minus })
      }
      const sorted = [...files].sort(([, a], [, b]) => b.plus + b.minus - a.plus - a.minus)
      // The automatic saves all carry the same words.
      const said = [...new Set(those.map(c => c.subject).filter(s => !s.endsWith('chore: Save setup changes')))]
      console.log(`\n${date} · ~/${repo.replaceAll('\\', '/')} · ${those.length} commits, ${files.size} files`)
      said.slice(0, 12).forEach(s => console.log(`  "${s}"`))
      sorted.slice(0, 15).forEach(([file, n]) => console.log(`  +${n.plus} -${n.minus}  ${file}`))
      if (sorted.length > 15) console.log(`  and ${sorted.length - 15} smaller ones`)
      const known = inbox.items.filter(i => (i.status === 'applied' && day(i.appliedMs) === date) || (i.status === 'failed' && day(i.failedMs) === date))
      if (known.length) console.log(`  in the history for that day: ${known.map(i => `${i.id} ${i.title}`).join('; ')}`)
    }
  }
  const count = repos.flatMap(r => r.commits).length
  console.log(count ? `\nRecord the big ones with \`record\`, then: outside done ${now}` : `No setup commits since ${day(outsideFrom())}.`)
} else if (cmd === 'record') {
  const s = JSON.parse(args[0] ?? '{}')
  const at = s.date ? Math.min(Date.parse(`${s.date}T12:00:00`), Date.now()) : Date.now()
  if (!KINDS.includes(s.kind) || !s.title || !s.did || !s.because || !(at > 0)) throw new Error('needs title, kind, did and because; date as 2026-12-19')
  const id = `u${inbox.nextId++}`
  inbox.items.push({
    id,
    kind: s.kind,
    title: String(s.title).slice(0, 120),
    detail: String(s.did),
    target: String(s.target ?? ''),
    project: join(homedir(), '.claude'),
    sources: [`outside-${at}`],
    firstSeenMs: at,
    lastSeenMs: at,
    status: 'applied',
    appliedMs: at,
    appliedNote: String(s.did),
    cause: String(s.because),
    ...(s.expected && { expected: String(s.expected) }),
    outside: true,
  })
  save(inbox)
  console.log(`${id} → in the history`)
} else if (cmd === 'add') {
  const [json, project = process.cwd()] = args
  const now = Date.now()
  const added = []
  for (const s of JSON.parse(json)) {
    if (!KINDS.includes(s.kind) || !s.title || !s.detail) throw new Error(`bad item: ${JSON.stringify(s)}`)
    const id = `u${inbox.nextId++}`
    inbox.items.push({
      id,
      kind: s.kind,
      title: String(s.title).slice(0, 120),
      detail: String(s.detail),
      target: String(s.target ?? ''),
      project,
      sources: [`manual-${now}`],
      firstSeenMs: now,
      lastSeenMs: now,
      status: 'open',
    })
    added.push(id)
  }
  save(inbox)
  console.log(`Added ${added.join(', ') || 'nothing'}`)
} else {
  console.error('usage: node inbox.mjs show|applied|failed|declined|dropped|history|outside|record|add ...')
  process.exit(1)
}
