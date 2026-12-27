// Finds empty and small Claude Code chats and moves the approved ones to the Recycle Bin.
//   node chats.mjs find [--brief]     the chats worth deleting, as JSON (--brief: id and kind only)
//   node chats.mjs delete <id> ...    only chats `find` lists right now; everything else is refused
//   node chats.mjs keep <id> ...      never suggest these again, unless they change
// The only writes are the Recycle Bin and `keptChats` in the Upgrades inbox. It never touches a
// project's memory/ folder, history.jsonl or a chat that may still be open.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'

const DAY = 86_400_000
export const MAX_PROMPTS = 2
export const SMALL_IDLE_MS = 7 * DAY
const DROP_MS = 30 * DAY
// Windows deletes for good what does not fit the Recycle Bin, so a big chat is never listed.
export const MAX_BYTES = 100 * 1024 * 1024
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// Commands that only run the app itself; any other command counts as a prompt.
const HOUSEKEEPING = new Set(
  'clear exit quit model effort fast login logout config resume compact help status usage cost context mcp plugin reload-plugins reload-skills keybindings chrome radio toolbox theme'.split(' '),
)
const EDITS = /^(Edit|Write|MultiEdit|NotebookEdit)$|__(publish|edit_version|create_from_type)/
const SHELLS = /^(Bash|PowerShell)$/
// What Claude Code itself writes into a user message. Anything else starting with < was typed or pasted.
const SYSTEM = /^(<(local-command-[\w-]+|command-[\w-]+|system-reminder|task-notification|bash-stdout|bash-stderr)\b|\[Request interrupted)/

export const defaults = () => ({ claude: join(homedir(), '.claude'), temp: join(tmpdir(), 'claude'), now: Date.now() })

// ---------------------------------------------------------------- READING

export const ls = dir => {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

const textOf = content =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n')
      : ''

const clip = (text, max = 240) => {
  const flat = text.replace(/[\x00-\x1f\x7f-\x9f\s]+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

// Calls `see` with each record until it returns false. Throws on a line that is not JSON.
export const eachRecord = async (file, see) => {
  const input = createReadStream(file, 'utf8')
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      if (line.trim() && see(JSON.parse(line)) === false) return
    }
  } finally {
    lines.close()
    input.destroy()
  }
}

const toolNames = rec =>
  rec.type === 'assistant' && Array.isArray(rec.message?.content)
    ? rec.message.content.filter(b => b?.type === 'tool_use').map(b => String(b.name))
    : []

// How many prompts a user record holds: typed text, an image, a real command, an answer to a question.
export const promptsIn = content => {
  const text = textOf(content).trim()
  const command = /<command-name>\/?([^<\s]+)/.exec(text)?.[1]
  const blocks = Array.isArray(content) ? content : []
  const isTyped = command
    ? !HOUSEKEEPING.has(command)
    : (text && !SYSTEM.test(text)) ||
      blocks.some(b => b?.type === 'image' || b?.type === 'document')
  const answers = blocks.filter(
    b => b?.type === 'tool_result' && /the user said:|questions have been answered|user has answered/i.test(textOf(b.content)),
  ).length
  return { count: (isTyped ? 1 : 0) + answers, text: isTyped ? (command ? `/${command}` : text) : '' }
}

// What one transcript holds, or undefined when it is not a chat to suggest.
// Stops at the first sign of real work, so long chats are cheap.
export const readChat = async file => {
  const c = { prompts: 0, replies: 0, title: '', project: '', asked: [], answer: '', commands: 0 }
  let isWork = false
  await eachRecord(file, rec => {
    if (rec.type === 'custom-title' || rec.type === 'pr-link' || rec.type === 'frame-link') isWork = true
    if (rec.type === 'ai-title') c.title = clip(String(rec.aiTitle ?? ''), 80)
    c.project ||= typeof rec.cwd === 'string' ? rec.cwd : ''
    // Typed while Claude was working.
    if (rec.type === 'attachment' && rec.attachment?.type === 'queued_command' && rec.attachment.commandMode === 'prompt') {
      c.prompts++
      c.asked.push(clip(textOf(rec.attachment.prompt)))
    }
    if (rec.message && !rec.isMeta && !rec.isSidechain) {
      if (rec.type === 'user') {
        const { count, text } = promptsIn(rec.message.content)
        c.prompts += count
        if (text) c.asked.push(clip(text))
      } else if (rec.type === 'assistant' && rec.message.model !== '<synthetic>') {
        c.replies++
        c.answer = clip(textOf(rec.message.content)) || c.answer
      }
    }
    const tools = toolNames(rec)
    c.commands += tools.filter(name => SHELLS.test(name)).length
    if (tools.some(name => EDITS.test(name)) || c.prompts > MAX_PROMPTS) isWork = true
    return !isWork
  })
  return isWork ? undefined : c
}

// True when a subagent of the chat edited files.
const didSubagentsEdit = async folder => {
  for (const entry of ls(folder)) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) {
      if (await didSubagentsEdit(path)) return true
    } else if (entry.name.endsWith('.jsonl')) {
      let isEdit = false
      await eachRecord(path, rec => !(isEdit = toolNames(rec).some(name => EDITS.test(name))))
      if (isEdit) return true
    }
  }
  return false
}

export const readInbox = claude => {
  const file = join(claude, 'toolbox', 'upgrades.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
}

// ---------------------------------------------------------------- WHICH CHATS

const isAlive = pid => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

// Open chats, and the start of the oldest open window. After /clear a window keeps writing to
// its old chat's folders, so any chat active since that start may still be in use.
export const openChats = (claude, alive = isAlive) => {
  const ids = new Set()
  let since = Infinity
  for (const entry of ls(join(claude, 'sessions')).filter(e => e.name.endsWith('.json'))) {
    const s = JSON.parse(readFileSync(join(claude, 'sessions', entry.name), 'utf8'))
    if (!alive(s.pid)) continue
    if (!Number.isFinite(s.startedAt)) throw new Error(`cannot tell when the window ${entry.name} opened`)
    ids.add(s.sessionId)
    since = Math.min(since, s.startedAt)
  }
  // Background chats can be reopened from the agents list.
  for (const entry of ls(join(claude, 'jobs')).filter(e => e.isDirectory())) {
    const file = join(claude, 'jobs', entry.name, 'state.json')
    for (const m of existsSync(file) ? readFileSync(file, 'utf8').matchAll(/"(?:sessionId|resumeSessionId)":\s*"([^"]+)"/g) : []) {
      ids.add(m[1])
    }
  }
  return { ids, since }
}

// The scratch folder's name: the first 8 bytes of the id's SHA-256, as 12 digits (found 2026-12-12).
export const scratchName = id =>
  String(createHash('sha256').update(id).digest().readBigUInt64BE(0) % 10n ** 12n).padStart(12, '0')

// Every place that holds one chat's own data; the transcript comes last.
export const placesOf = (id, project, { claude, temp }) => {
  if (!ID.test(id)) throw new Error(`not a chat id: ${id}`)
  const places = [
    join(claude, 'projects', project, id),
    join(claude, 'file-history', id),
    join(claude, 'session-env', id),
    join(claude, 'debug', `${id}.txt`),
    ...ls(temp).filter(e => e.isDirectory() && e.name !== 's').map(e => join(temp, e.name, id)),
    join(temp, 's', scratchName(id)),
    join(claude, 'projects', project, `${id}.jsonl`),
  ]
  return places.filter(path => {
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (stat?.isSymbolicLink()) throw new Error(`a link, not a chat's own data: ${path}`)
    return Boolean(stat)
  })
}

const sizeOf = path => {
  const stat = lstatSync(path)
  return stat.isDirectory() ? ls(path).reduce((sum, e) => sum + sizeOf(join(path, e.name)), 0) : stat.size
}

// The chats to suggest, and how many could not be read. Nothing is changed.
export const find = async (env = defaults(), alive = isAlive) => {
  const { claude, now } = env
  const open = openChats(claude, alive)
  const inbox = readInbox(claude)
  const kept = inbox?.keptChats ?? {}
  // Dropped from the Upgrades tab: quiet for 30 days.
  const dropped = new Set(
    (inbox?.items ?? [])
      .filter(i => i.kind === 'chats' && i.status === 'dropped' && now - (i.droppedMs ?? 0) < DROP_MS)
      .flatMap(i => i.sources),
  )
  const files = ls(join(claude, 'projects'))
    .filter(p => p.isDirectory())
    .flatMap(p =>
      ls(join(claude, 'projects', p.name))
        .filter(e => e.isFile() && e.name.endsWith('.jsonl') && ID.test(e.name.slice(0, -6)))
        .map(e => ({ id: e.name.slice(0, -6), folder: p.name })),
    )
  const copies = new Map()
  for (const f of files) copies.set(f.id, (copies.get(f.id) ?? 0) + 1)

  const chats = []
  let unreadable = 0
  for (const { id, folder } of files) {
    // One id in two project folders shares its side files: leave both.
    if (open.ids.has(id) || dropped.has(id) || copies.get(id) > 1) continue
    const file = join(claude, 'projects', folder, `${id}.jsonl`)
    try {
      const { mtimeMs } = statSync(file)
      if (mtimeMs >= open.since || kept[id] === mtimeMs) continue
      const c = await readChat(file)
      if (!c) continue
      const kind = c.prompts === 0 && c.replies === 0 ? 'empty' : 'small'
      if (kind === 'small' && now - mtimeMs < SMALL_IDLE_MS) continue
      const side = join(claude, 'projects', folder, id)
      if (existsSync(join(side, 'custom-title.json')) || (await didSubagentsEdit(side))) continue
      const bytes = placesOf(id, folder, env).reduce((sum, path) => sum + sizeOf(path), 0)
      if (bytes > MAX_BYTES) continue
      chats.push({ id, kind, folder, project: c.project, title: c.title, date: new Date(mtimeMs).toISOString().slice(0, 10), mtimeMs, kb: Math.ceil(bytes / 1024), prompts: c.prompts, commands: c.commands, asked: c.asked, answer: c.answer })
    } catch {
      unreadable++
    }
  }
  chats.sort((a, b) => a.kind.localeCompare(b.kind) || a.folder.localeCompare(b.folder) || b.mtimeMs - a.mtimeMs)
  return { chats, unreadable }
}

// ---------------------------------------------------------------- DELETING

// Reads { chats: [{ id, paths }] } from stdin and bins each path in order; a failure stops that chat only,
// before its transcript, so the same delete can be run again.
const BIN = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName Microsoft.VisualBasic
$in = [Console]::In.ReadToEnd() | ConvertFrom-Json
foreach ($chat in $in.chats) {
  try {
    foreach ($path in $chat.paths) {
      if ([IO.Directory]::Exists($path)) {
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($path, 'OnlyErrorDialogs', 'SendToRecycleBin', 'ThrowException')
      } elseif ([IO.File]::Exists($path)) {
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($path, 'OnlyErrorDialogs', 'SendToRecycleBin', 'ThrowException')
      }
    }
  } catch { [Console]::Error.WriteLine($chat.id + ': ' + $_.Exception.Message) }
}`

export const recycle = list => {
  // ASCII only, so no code page can change a path on the way in.
  const input = JSON.stringify({ chats: list }).replace(/[\u0080-￿]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
  const ran = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(BIN, 'utf16le').toString('base64')], {
    input,
    encoding: 'utf8',
    timeout: 300_000,
    windowsHide: true,
  })
  return ran.error ? ran.error.message : ran.stderr.trim()
}

export const isInside = (root, path) => {
  const rel = relative(resolve(root), resolve(path))
  return rel !== '' && !isAbsolute(rel) && rel.split(sep)[0] !== '..'
}

export const remove = async (ids, env = defaults(), { alive = isAlive, bin = recycle } = {}) => {
  const bad = ids.filter(id => !ID.test(id))
  if (!ids.length || bad.length) throw new Error(bad.length ? `not a chat id: ${bad.join(', ')}` : 'no chat ids given')
  // Looked up again now: a chat that grew, was opened or was kept since is refused.
  const listed = new Map((await find(env, alive)).chats.map(c => [c.id, c]))
  const wanted = [...new Set(ids)]
  const refused = wanted.filter(id => !listed.has(id))
  const list = wanted
    .filter(id => listed.has(id))
    .map(id => ({ id, paths: placesOf(id, listed.get(id).folder, env) }))
  for (const path of list.flatMap(c => c.paths)) {
    if (!isInside(env.claude, path) && !isInside(env.temp, path)) throw new Error(`outside the chat folders: ${path}`)
  }
  const problem = list.length ? bin(list) : ''
  const left = list.flatMap(c => c.paths).filter(path => existsSync(path))
  const deleted = list.filter(c => !c.paths.some(path => existsSync(path))).map(c => c.id)
  return { deleted, refused, left, problem }
}

// ---------------------------------------------------------------- KEEPING

export const keep = (ids, { claude } = defaults()) => {
  const bad = ids.filter(id => !ID.test(id))
  if (bad.length) throw new Error(`not a chat id: ${bad.join(', ')}`)
  const found = {}
  for (const p of ls(join(claude, 'projects')).filter(e => e.isDirectory())) {
    for (const id of ids) {
      const stat = statSync(join(claude, 'projects', p.name, `${id}.jsonl`), { throwIfNoEntry: false })
      if (stat) found[id] = stat.mtimeMs
    }
  }
  // Read last, so a write by the Toolbox mod a moment ago is not lost.
  const inbox = readInbox(claude)
  if (!inbox) throw new Error('there is no Upgrades inbox yet')
  inbox.keptChats = { ...inbox.keptChats, ...found }
  // Same as inbox.mjs: the Toolbox mod never reads half a file.
  const file = join(claude, 'toolbox', 'upgrades.json')
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(inbox, null, 2)}\n`)
  renameSync(tmp, file)
  return Object.keys(found)
}

// ---------------------------------------------------------------- COMMAND LINE

const main = async ([cmd, ...args]) => {
  if (cmd === 'find') {
    const { chats, unreadable } = await find()
    const isBrief = args.includes('--brief')
    console.log(JSON.stringify({ unreadable, chats: isBrief ? chats.map(({ id, kind }) => ({ id, kind })) : chats }, null, isBrief ? 0 : 1))
  } else if (cmd === 'delete') {
    const result = await remove(args)
    console.log(JSON.stringify(result, null, 1))
    if (result.left.length || result.problem) process.exitCode = 1
  } else if (cmd === 'keep') {
    console.log(`Kept ${keep(args).length} of ${args.length}`)
  } else {
    console.error('usage: node chats.mjs find [--brief] | delete <id> ... | keep <id> ...')
    process.exitCode = 1
  }
}

// By name, not by URL: run through the ~/.claude/skills link, the two paths differ.
if (basename(process.argv[1] ?? '') === 'chats.mjs') {
  await main(process.argv.slice(2))
}
