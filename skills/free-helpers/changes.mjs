// What a helper with full access did: the files that changed anywhere on the PC, the commands it ran, and an undo point.
// It informs, it doesn't limit. What it can't see is in NOT_COVERED.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOME = homedir()
export const NOT_COVERED = 'installed programs (Windows, Program Files, ProgramData), apps\' own data (AppData), other drives, package caches (.bun, .cache, npm-cache), editor extensions, inside node_modules, and anything that isn\'t a file, such as a push, a web request or a program left running'
const SCAN = join(dirname(fileURLToPath(import.meta.url)), 'scan.ps1')
const SYSTEM = /^(windows|program files.*|programdata|users|perflogs|recovery|inetpub|config\.msi|documents and settings|system volume information|\$.*)$/i

// The whole home folder and every folder on the drive that isn't Windows' own. Left out: caches of downloaded packages, and
// apps' own data, which changes all the time without anyone touching it.
export const watched = (home = HOME) => {
  const drive = resolve(home, '/')
  return {
    roots: [
      home,
      ...readdirSync(drive, { withFileTypes: true }).filter(e => e.isDirectory() && !SYSTEM.test(e.name)).map(e => join(drive, e.name)),
      join(home, 'AppData', 'Roaming', 'Code', 'User'),
      join(home, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu'),
    ],
    skip: [
      'AppData', '.cache', '.bun', 'npm-cache', '.vscode/extensions', '.antigravity/extensions', '.antigravity-ide/extensions',
      'AppData/Roaming/Code/User/globalStorage', 'AppData/Roaming/Code/User/workspaceStorage', 'AppData/Roaming/Code/User/History',
    ].map(p => join(home, p)),
    skipNames: ['node_modules', '__pycache__'],
  }
}

// Files that Claude Code, Antigravity and this helper write for themselves during any run. Only these exact places: a wider
// pattern would hide a changed setting.
const OWN = [
  /^\/\.gemini\/antigravity-cli\/(brain|conversations|log|cache|mcp|implicit|annotations|presence|daemon|media_cas|persistent_terminals|crashes|updater)\//,
  /^\/\.gemini\/antigravity-cli\/(conversation_summaries\.db[^/]*|cli\.log|history\.jsonl|last_check\.timestamp|[^/]+\.pb|[^/]+\.pbtxt)$/,
  /^\/\.gemini\/config\/clean-view-state\//,
  /^\/\.config\/configstore\/(update-notifier-)?firebase-tools\.json$/, // its Firebase tool server, at every start
  /^\/\.claude\/(file-history|sessions|session-env|shell-snapshots|telemetry|cache|debug|ide|jobs|daemon|paste-cache|todos)\//,
  /^\/\.claude\/projects\/.*(\.jsonl|\/tool-results\/.*)$/,
  /^\/\.claude\/skills\/synced\/[^/]+\/(\.last-complete-round|manifest\.json)$/,
  /^\/\.claude\/(history\.jsonl|helpers\/(runs\/.*|log\.jsonl|agy\.lock))$/,
  /^\/ntuser[^/]*$/,
]
const slash = p => p.replace(/\\/g, '/')
const low = p => slash(p).toLowerCase()
export const isOwn = (path, home = HOME) => {
  const p = low(path)
  return p.includes('/.git/objects/') || (p.startsWith(`${low(home)}/`) && OWN.some(re => re.test(p.slice(home.length))))
}

const scan = args => {
  const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', SCAN, ...args], { encoding: 'utf8', windowsHide: true, timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] })
  if (run.status !== 0) throw new Error(`couldn't list the files: ${run.error?.message ?? (run.stderr || '').trim().slice(-300)}`)
}

// Call it before the run; call changes() after. Gives [{ kind: 'A'|'M'|'D', path }]. envFiles are the .env files on the list, so
// each can be closed to its file tool by name.
export const startWatch = (config = watched()) => {
  const dir = mkdtempSync(join(tmpdir(), 'helper-scan-'))
  const at = name => join(dir, name)
  const clean = () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  try {
    writeFileSync(at('config.json'), JSON.stringify(config))
    scan(['-Config', at('config.json'), '-Out', at('before.tsv')])
  } catch (err) {
    clean()
    throw err
  }
  const envFiles = readFileSync(at('before.tsv'), 'utf8').split(/\r?\n/).map(l => l.split('\t')[0])
    .filter(p => /[\\/]\.env(\.[^\\/]+)?$/i.test(p) && !/\.(example|sample|template)$/i.test(p))
  const changes = () => {
    try {
      scan(['-Config', at('config.json'), '-Before', at('before.tsv'), '-Out', at('diff.tsv')])
      return readFileSync(at('diff.tsv'), 'utf8').split(/\r?\n/).filter(Boolean).map(l => ({ kind: l[0], path: l.slice(2) })).filter(c => !isOwn(c.path))
    } finally {
      clean()
    }
  }
  return { envFiles, changes }
}

// ---------- its own record ----------

const unquote = v => {
  try {
    return String(JSON.parse(v))
  } catch {
    return String(v ?? '')
  }
}
// Conversations begun since a moment, for a run that was cut off before it could name its own.
export const conversationsSince = (brain, sinceMs) => (existsSync(brain) ? readdirSync(brain) : []).filter(d => statSync(join(brain, d)).birthtimeMs >= sinceMs)

// Commands, files written with its file tool, and other tools worth knowing about, its subagents' included. Takes one
// conversation or several.
export const actions = (conversations, brain) => {
  const did = { commands: [], wrote: [], other: [], records: [] }
  const todo = [conversations].flat()
  for (const id of todo) {
    if (!id) continue
    const own = join(brain, String(id), '.system_generated')
    const subs = join(own, 'subagents')
    for (const f of existsSync(subs) ? readdirSync(subs) : []) if (!todo.includes(basename(f, '.json'))) todo.push(basename(f, '.json'))
    // The short one cuts long commands.
    const file = ['transcript_full.jsonl', 'transcript.jsonl'].map(n => join(own, 'logs', n)).find(existsSync)
    if (!file) continue
    did.records.push(file)
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      let calls = []
      try {
        calls = JSON.parse(line).tool_calls ?? []
      } catch {}
      for (const { name, args = {} } of calls) {
        if (name === 'run_command') did.commands.push(unquote(args.CommandLine))
        else if (/^(write|edit|multi_edit|delete|move|rename)_?\w*file/.test(name)) did.wrote.push(unquote(args.Path))
        else if (/^(call_mcp_tool|schedule|execute_url)$/.test(name)) did.other.push(`${name} ${JSON.stringify(args).slice(0, 200)}`)
      }
    }
  }
  return did
}

// ---------- the project itself ----------

// Line endings are kept as they are, or undoing a change would rewrite them.
const RAW = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false']
const git = (args, cwd, { env, input, encoding = 'utf8' } = {}) => execFileSync('git', [...RAW, ...args], { cwd, input, encoding, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1024 * 1024 * 1024, env: { ...process.env, ...env } })
const names = text => text.split('\0').filter(Boolean)
const head = root => {
  try {
    return git(['rev-parse', '--verify', '-q', 'HEAD'], root).trim()
  } catch {
    return ''
  }
}
// The project exactly as it is now, uncommitted and new files included, kept as a commit that no branch shows. It works on a
// copy of the index, so staged files stay as they are. Files that .gitignore names are not in it.
// The point after a run is given the one before it: what counts as ignored is settled before the run, so a .gitignore the
// helper changed can't make the undo delete the user's ignored files, or lose files that were in the first point.
// skipped: what git couldn't read (a file called "nul", a new repo without a commit), so it is in no point and has no undo.
export const savePoint = (root, ref, before) => {
  const dir = mkdtempSync(join(tmpdir(), 'helper-index-'))
  try {
    const env = { GIT_INDEX_FILE: join(dir, 'index') }
    const at = head(root)
    const start = before?.commit ?? at
    if (start) git(['read-tree', start], root, { env })
    const ignored = before?.ignored ?? names(git(['ls-files', '-oi', '--exclude-standard', '--directory', '-z'], root))
    const add = spawnSync('git', [...RAW, 'add', '-A', '--ignore-errors'], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } })
    const skipped = add.status === 0 ? [] : add.stderr.split('\n').filter(l => l.startsWith('error:')).map(l => l.slice(7).trim())
    if (add.status !== 0 && !skipped.length) throw new Error(`git add failed: ${add.stderr.trim().slice(-300)}`)
    if (before) {
      const files = new Set(ignored.filter(p => !p.endsWith('/')).map(low))
      const folders = ignored.filter(p => p.endsWith('/')).map(low)
      const had = new Set(names(git(['ls-tree', '-r', '--name-only', '-z', before.commit], root)))
      const drop = names(git(['ls-files', '-z'], root, { env })).filter(p => !had.has(p) && (files.has(low(p)) || folders.some(d => low(p).startsWith(d))))
      if (drop.length) git(['update-index', '--force-remove', '-z', '--stdin'], root, { env, input: drop.join('\0') + '\0' })
    }
    const tree = git(['write-tree'], root, { env }).trim()
    const commit = git(['-c', 'user.name=helper', '-c', 'user.email=helper@localhost', 'commit-tree', tree, ...(at ? ['-p', at] : []), '-m', `helper save point ${ref}`], root).trim()
    git(['update-ref', `refs/helper/${ref}`, commit], root)
    return { commit, head: at, ignored, skipped }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
export const dropPoints = (root, id) => {
  for (const when of ['before', 'after']) {
    try {
      git(['update-ref', '-d', `refs/helper/${id}-${when}`], root)
    } catch {}
  }
}
// The diff stays raw bytes: as text, anything that isn't UTF-8 would be damaged by the undo. --no-textconv, because Git for
// Windows otherwise writes PDF and Word files as text, which can't be undone.
export const undoCommand = (root, diffFile) => `git -C "${slash(resolve(root))}" -c core.autocrlf=false apply -R "${slash(diffFile)}"`
export const between = (root, before, after) => ({
  diff: git(['diff', '--binary', '--no-ext-diff', '--no-textconv', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', before.commit, after.commit], root, { encoding: 'buffer' }),
  stat: git(['diff', '--stat', '--no-ext-diff', '--no-color', before.commit, after.commit], root).trim(),
  names: names(git(['diff', '--name-only', '--no-renames', '-z', before.commit, after.commit], root)),
  commits: after.head === before.head ? '' : before.head && after.head ? git(['log', '--oneline', `${before.head}..${after.head}`], root).trim() || `HEAD moved from ${before.head.slice(0, 8)} to ${after.head.slice(0, 8)}` : 'the first commit was made',
})

// ---------- the report ----------

const KIND = { A: 'new', M: 'changed', D: 'deleted' }
// One line per file; a folder with many is one line. The full list goes to a file.
export const summarise = (list, wrote = [], perFolder = 6) => {
  const mine = new Set(wrote.map(p => low(resolve(p))))
  const folders = new Map()
  for (const c of list) {
    // Everything inside a .git folder is one line: that project had a commit, a checkout or a fetch.
    const repo = slash(c.path).match(/^(.*?\/\.git)\//)?.[1]
    const key = repo ?? slash(dirname(c.path))
    folders.set(key, [...(folders.get(key) ?? []), c])
  }
  return [...folders].flatMap(([folder, files]) => {
    if (files.length < perFolder && !folder.endsWith('/.git')) return files.map(c => `${KIND[c.kind]}: ${slash(c.path)}${mine.has(low(c.path)) ? ' (its file tool)' : ''}`)
    const counts = Object.entries(KIND).map(([k, word]) => [files.filter(c => c.kind === k).length, word]).filter(([n]) => n)
    return [`${folder}/: ${counts.map(([n, word]) => `${n} ${word}`).join(', ')}`]
  })
}

// Splits the drive-wide list: files the project's diff already shows are dropped, ignored ones inside it are kept apart, and so
// is its .git folder (branches, stashes, hooks, settings), without the parts that change with every git command.
export const split = (list, root, shownNames) => {
  const base = `${low(resolve(root))}/`
  const shown = new Set(shownNames.map(n => base + low(n)))
  const inside = c => low(c.path).startsWith(base)
  const inGit = c => low(c.path).startsWith(`${base}.git/`)
  return {
    ignored: list.filter(c => inside(c) && !inGit(c) && !shown.has(low(c.path))),
    repo: list.filter(c => inGit(c) && !/^(index|index\.lock|logs\/.*|refs\/helper\/.*)$/.test(low(c.path).slice(base.length + 5))),
    outside: list.filter(c => !inside(c)),
  }
}
