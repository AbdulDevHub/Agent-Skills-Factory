// What a helper with full access did: the files that changed anywhere on the PC, the commands it ran, and an undo point.
// It informs, it doesn't limit. Not covered: installed apps' own data (AppData), the inside of node_modules, and anything that
// isn't a file (a push, a web request, a program left running). Those show up only as commands.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOME = homedir()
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

// Files that Claude Code, Antigravity and this helper write for themselves during any run.
const OWN = [
  /\/\.gemini\/antigravity[^/]*\/(?!settings\.json$)/,
  /\/\.claude\/(file-history|sessions|session-env|shell-snapshots|telemetry|cache|debug|ide|jobs|daemon|paste-cache|todos)\//,
  /\/\.claude\/projects\/.*(\.jsonl|\/tool-results\/.*)$/,
  /\/\.claude\/(history\.jsonl|helpers\/(runs\/.*|log\.jsonl|agy\.lock))$/,
  /\/\.git\/objects\//,
  /\/ntuser[^/]*$/,
]
const slash = p => p.replace(/\\/g, '/')
export const isOwn = path => OWN.some(re => re.test(slash(path).toLowerCase()))

const scan = args => {
  const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', SCAN, ...args], { encoding: 'utf8', windowsHide: true, timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] })
  if (run.status !== 0) throw new Error(`couldn't list the files: ${run.error?.message ?? (run.stderr || '').trim().slice(-300)}`)
}

// Call it before the run; call what it returns after. Gives [{ kind: 'A'|'M'|'D', path }].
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
  return () => {
    try {
      scan(['-Config', at('config.json'), '-Before', at('before.tsv'), '-Out', at('diff.tsv')])
      return readFileSync(at('diff.tsv'), 'utf8').split(/\r?\n/).filter(Boolean).map(l => ({ kind: l[0], path: l.slice(2) })).filter(c => !isOwn(c.path))
    } finally {
      clean()
    }
  }
}

// ---------- its own record ----------

const unquote = v => {
  try {
    return String(JSON.parse(v))
  } catch {
    return String(v ?? '')
  }
}
// Commands, files written with its file tool, and other tools worth knowing about, its subagents' included.
export const actions = (conversationId, brain) => {
  const did = { commands: [], wrote: [], other: [], records: [] }
  const todo = [conversationId]
  for (const id of todo) {
    if (!id) continue
    const own = join(brain, String(id), '.system_generated')
    const subs = join(own, 'subagents')
    for (const f of existsSync(subs) ? readdirSync(subs) : []) if (!todo.includes(basename(f, '.json'))) todo.push(basename(f, '.json'))
    const file = join(own, 'logs', 'transcript.jsonl')
    if (!existsSync(file)) continue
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

const git = (args, cwd, env) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...env } })
const head = root => {
  try {
    return git(['rev-parse', '--verify', '-q', 'HEAD'], root).trim()
  } catch {
    return ''
  }
}
// The project exactly as it is now, uncommitted and new files included, kept as a commit that no branch shows. It works on a
// copy of the index, so staged files stay as they are. Files that .gitignore names are not in it.
export const savePoint = (root, ref) => {
  const dir = mkdtempSync(join(tmpdir(), 'helper-index-'))
  try {
    const env = { GIT_INDEX_FILE: join(dir, 'index') }
    const at = head(root)
    if (at) git(['read-tree', at], root, env)
    git(['add', '-A'], root, env)
    const tree = git(['write-tree'], root, env).trim()
    const commit = git(['-c', 'user.name=helper', '-c', 'user.email=helper@localhost', 'commit-tree', tree, ...(at ? ['-p', at] : []), '-m', `helper save point ${ref}`], root).trim()
    git(['update-ref', `refs/helper/${ref}`, commit], root)
    return { commit, head: at }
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
export const between = (root, before, after) => ({
  diff: git(['diff', '--binary', '--no-ext-diff', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', before.commit, after.commit], root),
  stat: git(['diff', '--stat', '--no-ext-diff', '--no-color', before.commit, after.commit], root).trim(),
  names: git(['diff', '--name-only', '--no-renames', '-z', before.commit, after.commit], root).split('\0').filter(Boolean),
  commits: after.head === before.head ? '' : before.head && after.head ? git(['log', '--oneline', `${before.head}..${after.head}`], root).trim() || `HEAD moved from ${before.head.slice(0, 8)} to ${after.head.slice(0, 8)}` : 'the first commit was made',
})

// ---------- the report ----------

const KIND = { A: 'new', M: 'changed', D: 'deleted' }
// One line per file; a folder with many is one line. The full list goes to a file.
export const summarise = (list, wrote = [], perFolder = 6) => {
  const mine = new Set(wrote.map(p => slash(resolve(p)).toLowerCase()))
  const folders = new Map()
  for (const c of list) {
    // Everything inside a .git folder is one line: that project had a commit, a checkout or a fetch.
    const repo = slash(c.path).match(/^(.*?\/\.git)\//)?.[1]
    const key = repo ?? slash(dirname(c.path))
    folders.set(key, [...(folders.get(key) ?? []), c])
  }
  return [...folders].flatMap(([folder, files]) => {
    if (files.length < perFolder && !folder.endsWith('/.git')) return files.map(c => `${KIND[c.kind]}: ${slash(c.path)}${mine.has(slash(c.path).toLowerCase()) ? ' (its file tool)' : ''}`)
    const counts = Object.entries(KIND).map(([k, word]) => [files.filter(c => c.kind === k).length, word]).filter(([n]) => n)
    return [`${folder}/: ${counts.map(([n, word]) => `${n} ${word}`).join(', ')}`]
  })
}

// Splits the drive-wide list: files the project's diff already shows are dropped, ignored ones inside it are kept apart.
export const split = (list, root, names) => {
  const base = `${slash(resolve(root)).toLowerCase()}/`
  const shown = new Set(names.map(n => base + n.toLowerCase()))
  const inside = c => slash(c.path).toLowerCase().startsWith(base)
  return {
    ignored: list.filter(c => inside(c) && !shown.has(slash(c.path).toLowerCase()) && !slash(c.path).toLowerCase().startsWith(`${base}.git/`)),
    outside: list.filter(c => !inside(c)),
  }
}
