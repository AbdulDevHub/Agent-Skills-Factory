// Finds saved memories that look wrong or are due for a check, and removes the approved ones.
//   node memories.mjs find [--brief]             the memories to check, as JSON (--brief: ids only)
//   node memories.mjs list <project>             every memory of one project, due or not, with its hash
//   node memories.mjs asked <project>            what the user typed in that project's chats since the last check
//   node memories.mjs checked <id> <hash> ...    looked at: quiet until the text changes or 60 days pass
//   node memories.mjs remove <id> <hash>         only when unchanged since `hash` and saved in Git
// An id is "<project folder>/<file>.md"; <project> is that folder's name. It can tell that a named file is
// missing, never whether a sentence is true: that is the reader's job (SKILL.md, "Tidy memories").
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { eachRecord, ls, promptsIn, readInbox } from './chats.mjs'

const DAY = 86_400_000
export const RECHECK_MS = 60 * DAY
export const FRESH_MS = 14 * DAY
const DROP_MS = 30 * DAY
const INDEX = 'MEMORY.md'
// Claude Code loads no more of the index than this.
const INDEX_LINES = 200
export const ASKED_CHARS = 60_000
const PROMPT_CHARS = 600

export const defaults = () => ({ claude: join(homedir(), '.claude'), home: homedir(), now: Date.now() })
// Git may turn line endings around when it brings a file back: the same words keep the same hash.
export const hashOf = text => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex').slice(0, 12)

// The file behind an id; throws on anything that is not a plain .md file in a project's memory folder.
const fileOf = (id, { claude }) => {
  const [project, name, ...rest] = id.split('/')
  const isName = part => part && part !== '.' && part !== '..' && !/[\\:*?"<>|]/.test(part)
  if (rest.length || !isName(project) || !isName(name) || !name.endsWith('.md')) throw new Error(`not a memory id: ${id}`)
  const folder = join(claude, 'projects', project, 'memory')
  const file = join(folder, name)
  for (const path of [join(claude, 'projects', project), folder, file]) {
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) throw new Error(`no such memory: ${id}`)
    if (stat.isSymbolicLink() || (path === file && !stat.isFile())) throw new Error(`not a plain file: ${id}`)
  }
  return file
}

// ---------------------------------------------------------------- FAULTS

// Where a path like `Code/App` may start, when its first folder is really there. Any other relative path is
// left alone: there is no telling which folder it starts from.
const BASES = ['Downloads', 'Documents', 'Desktop']

// Paths written in backticks, without patterns (<slug>, *, {a,b}, …).
export const pathsIn = text =>
  [...text.matchAll(/`([^`\r\n]+)`/g)]
    .map(m => m[1].trim())
    .filter(p => /^(~[\\/]|[A-Za-z]:[\\/]|\w[\w. -]*[\\/])/.test(p) && !/[<>*?{}|"$…]|\.\.\./.test(p))
    // "file.ts:42" points into a file.
    .map(p => p.replace(/(\.\w+):\d+(-\d+)?$/, '$1'))

const isMissing = (path, home) => {
  if (path.startsWith('~')) return !existsSync(join(home, path.slice(2)))
  if (/^[A-Za-z]:/.test(path)) return !existsSync(path)
  const base = BASES.map(b => join(home, b)).find(b => existsSync(join(b, path.split(/[\\/]/)[0])))
  return Boolean(base) && !existsSync(join(base, path))
}

const linksIn = index => [...index.matchAll(/\]\(([^)\s]+\.md)\)/g)].map(m => m[1]).filter(l => !/^[a-z]+:|[\\/]/i.test(l))

const faultsOf = (name, text, index, names, home) => {
  const faults = []
  if (name === INDEX) {
    for (const link of new Set(linksIn(text))) if (!names.has(link)) faults.push(`points to a missing memory: ${link}`)
    const lines = text.trimEnd().split('\n').length
    if (lines > INDEX_LINES) faults.push(`${lines} lines: only the first ${INDEX_LINES} are loaded`)
  } else if (!linksIn(index).includes(name)) faults.push('not in the index')
  for (const path of new Set(pathsIn(text))) {
    if (isMissing(path, home)) faults.push(`names a missing path: ${path}`)
  }
  return faults
}

// Every memory of the given projects (all of them by default), due or not.
export const list = (env = defaults(), projects) => {
  const { claude, home, now } = env
  const inbox = readInbox(claude)
  const checked = inbox?.checkedMemories ?? {}
  const dropped = new Set(
    (inbox?.items ?? [])
      .filter(i => i.kind === 'memories' && i.status === 'dropped' && now - (i.droppedMs ?? 0) < DROP_MS)
      .flatMap(i => i.sources),
  )
  const all = []
  for (const p of ls(join(claude, 'projects')).filter(e => e.isDirectory() && (!projects || projects.includes(e.name)))) {
    const folder = join(claude, 'projects', p.name, 'memory')
    const files = ls(folder).filter(e => e.isFile() && e.name.endsWith('.md'))
    const names = new Set(files.map(f => f.name))
    const index = names.has(INDEX) ? readFileSync(join(folder, INDEX), 'utf8') : ''
    for (const { name } of files) {
      const id = `${p.name}/${name}`
      const text = readFileSync(join(folder, name), 'utf8')
      const { mtimeMs } = statSync(join(folder, name))
      const hash = hashOf(text)
      const mark = checked[id]
      const faults = faultsOf(name, text, index, names, home)
      // The index is only checked for faults: its lines are checked with the memories they name.
      const isTime = name !== INDEX && now - (mark?.ms ?? 0) >= RECHECK_MS && now - mtimeMs >= FRESH_MS
      // A fault that was looked at and kept stays quiet for as long as the text is the same; a new one does not.
      const known = mark?.hash === hash ? (mark.faults ?? []) : []
      const isDue = !dropped.has(id) && (isTime || faults.some(f => !known.includes(f)))
      all.push({ id, hash, due: isDue, faults, bytes: Buffer.byteLength(text), edited: new Date(mtimeMs).toISOString().slice(0, 10), checked: mark ? new Date(mark.ms).toISOString().slice(0, 10) : '' })
    }
  }
  return all
}

// The memories to check, visible faults first. Nothing is changed.
export const find = (env = defaults()) =>
  list(env)
    .filter(m => m.due)
    .sort((a, b) => b.faults.length - a.faults.length || a.id.localeCompare(b.id))

// ---------------------------------------------------------------- THE USER'S OWN WORDS

const secretPatterns = async claude => {
  const file = join(claude, 'hooks', 'save-setup.mjs')
  const { SECRETS } = await import(pathToFileURL(file))
  if (!Array.isArray(SECRETS) || !SECRETS.length) throw new Error(`no key patterns in ${file}`)
  return SECRETS.map(([, pattern]) => pattern)
}

// The user's own words in one record: a prompt, a command with what follows it, or an answer to a question
// (with the question, which gives a "yes" its meaning). Never a summary Claude wrote of an earlier chat.
const ANSWERED = /^(Your questions have been answered|User has answered|The user said)/i
const saidIn = rec => {
  if (rec.type === 'attachment' && rec.attachment?.type === 'queued_command' && rec.attachment.commandMode === 'prompt') return promptsIn(rec.attachment.prompt).text
  if (rec.type !== 'user' || rec.isMeta || rec.isSidechain || rec.isCompactSummary) return ''
  const content = rec.message?.content
  const typed = promptsIn(content).text
  const args = /<command-args>([^<]+)</.exec(typeof content === 'string' ? content : '')?.[1]
  const answers = (Array.isArray(content) ? content : [])
    .filter(b => b?.type === 'tool_result')
    .map(b => (typeof b.content === 'string' ? b.content : (b.content ?? []).map(c => c.text ?? '').join('')).trim())
    .filter(text => ANSWERED.test(text))
  return [typed && args ? `${typed} ${args}` : typed, ...answers].filter(Boolean).join('\n')
}

// What was typed in the project's chats since its due memories were last checked, newest first.
export const asked = async (project, env = defaults(), patterns) => {
  const { claude } = env
  const folder = join(claude, 'projects', project)
  const mine = list(env, [project])
  if (!mine.length) throw new Error(`no memories in ${project}`)
  const secrets = patterns ?? (await secretPatterns(claude))
  const marks = readInbox(claude)?.checkedMemories ?? {}
  const due = mine.filter(m => m.due)
  const since = due.length ? Math.min(...due.map(m => marks[m.id]?.ms ?? 0)) : 0
  const said = []
  let unreadable = 0
  let hidden = 0
  const files = ls(folder).filter(e => e.isFile() && e.name.endsWith('.jsonl')).map(e => join(folder, e.name))
  for (const file of files) {
    if (statSync(file).mtimeMs < since) continue
    try {
      await eachRecord(file, rec => {
        const text = saidIn(rec)
        const ms = Date.parse(rec.timestamp ?? '')
        if (!text || !(ms >= since)) return
        if (secrets.some(pattern => pattern.test(text))) hidden++
        else said.push({ ms, text: text.length > PROMPT_CHARS ? `${text.slice(0, PROMPT_CHARS)} […]` : text })
      })
    } catch {
      unreadable++
    }
  }
  said.sort((a, b) => b.ms - a.ms)
  const lines = []
  let size = 0
  for (const { ms, text } of said) {
    const line = `[${new Date(ms).toISOString().slice(0, 10)}] ${text}`
    if (size + line.length > ASKED_CHARS) break
    lines.push(line)
    size += line.length
  }
  return { lines, left: said.length - lines.length, hidden, unreadable }
}

// ---------------------------------------------------------------- CHANGES

const unchanged = (id, hash, env) => {
  const file = fileOf(id, env)
  if (hashOf(readFileSync(file, 'utf8')) !== hash) throw new Error(`changed since it was read: ${id}`)
  return file
}

export const markChecked = (pairs, env = defaults()) => {
  if (!pairs.length) throw new Error('give an id and its hash')
  for (const [id, hash] of pairs) unchanged(id, hash, env)
  const projects = [...new Set(pairs.map(([id]) => id.split('/')[0]))]
  const faults = new Map(list(env, projects).map(m => [m.id, m.faults]))
  // Read last, so a write by the Toolbox mod a moment ago is not lost.
  const inbox = readInbox(env.claude)
  if (!inbox) throw new Error('there is no Upgrades inbox yet')
  const marks = { ...inbox.checkedMemories, ...Object.fromEntries(pairs.map(([id, hash]) => [id, { hash, ms: env.now, faults: faults.get(id) ?? [] }])) }
  const isThere = id => {
    const [project, name] = id.split('/')
    return existsSync(join(env.claude, 'projects', project, 'memory', name))
  }
  inbox.checkedMemories = Object.fromEntries(Object.entries(marks).filter(([id]) => isThere(id)))
  // Same as inbox.mjs: the Toolbox mod never reads half a file.
  const file = join(env.claude, 'toolbox', 'upgrades.json')
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(inbox, null, 2)}\n`)
  renameSync(tmp, file)
}

// The commit that holds the file exactly as it is now; throws when Git could not bring it back.
const savedIn = file => {
  const git = (...args) => spawnSync('git', ['-C', dirname(file), '--literal-pathspecs', ...args], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
  const commit = git('log', '-1', '--format=%h', '--', basename(file))
  const status = git('status', '--porcelain', '--ignored', '--', basename(file))
  if (commit.status !== 0 || status.status !== 0) throw new Error(`Git could not be asked: ${(commit.stderr || status.stderr || 'it did not run').trim()}`)
  if (!commit.stdout.trim() || status.stdout.trim()) throw new Error('this version is not saved in Git yet')
  return commit.stdout.trim()
}

// Unlike `git checkout`, this stages nothing: a staged file makes the automatic setup save wait.
export const undoOf = (id, commit) => {
  const [project, name] = id.split('/')
  return ['restore', `--source=${commit}`, '--', `projects/${project}/memory/${name}`]
}

// Returns the commit to bring it back from.
export const remove = (id, hash, env = defaults()) => {
  if (id.split('/')[1]?.toLowerCase() === INDEX.toLowerCase()) throw new Error('the index is never removed')
  const file = unchanged(id, hash, env)
  const commit = savedIn(file)
  unlinkSync(file)
  return commit
}

// ---------------------------------------------------------------- COMMAND LINE

const main = async ([cmd, ...args]) => {
  if (cmd === 'find') {
    const memories = find()
    const isBrief = args.includes('--brief')
    console.log(JSON.stringify({ memories: isBrief ? memories.map(({ id }) => ({ id })) : memories }, null, isBrief ? 0 : 1))
  } else if (cmd === 'list' && args.length === 1) {
    console.log(JSON.stringify(list(defaults(), args), null, 1))
  } else if (cmd === 'asked' && args.length === 1) {
    const { lines, left, hidden, unreadable } = await asked(args[0])
    console.log(lines.join('\n'))
    console.log(`--- ${lines.length} messages, newest first. Cut off: ${left} older. Left out, may hold a key: ${hidden}. Chats that could not be read: ${unreadable}.`)
  } else if (cmd === 'checked' && args.length && args.length % 2 === 0) {
    markChecked(Array.from({ length: args.length / 2 }, (_, i) => args.slice(i * 2, i * 2 + 2)))
    console.log(`Marked ${args.length / 2} as checked`)
  } else if (cmd === 'remove' && args.length === 2) {
    const commit = remove(...args)
    console.log(`Removed ${args[0]}\nTo bring it back: git -C ~/.claude ${undoOf(args[0], commit).join(' ')}\n(its line in ${INDEX} comes back the same way, or by hand)`)
  } else {
    console.error('usage: node memories.mjs find [--brief] | list <project> | asked <project> | checked <id> <hash> ... | remove <id> <hash>')
    process.exitCode = 1
  }
}

// By name, not by URL: run through the ~/.claude/skills link, the two paths differ.
if (basename(process.argv[1] ?? '') === 'memories.mjs') {
  await main(process.argv.slice(2))
}
