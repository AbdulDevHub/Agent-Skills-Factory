// The three trusted command-line helpers: Antigravity (agy), Codex and Grok. helper.mjs runs the privacy guard first,
// then calls these. Each takes a ready prompt and returns { status, answer, denied, conversationId, error, servedBy }.
//
// Antigravity rules (Google's terms, read 2026-12-18): only the unmodified agy program, one run at a time, never in a
// loop or on a schedule, never its sign-in tokens. Its log holds the account email, so nothing here prints it.
import { spawnSync } from 'node:child_process'
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'

const HOME = homedir()
const DAY_MS = 24 * 3600 * 1000
const AGY_DAILY_LIMIT = 20 // a brake on accidental loops; a normal day is under 10
const AGY_LOCK_STALE_MS = 40 * 60 * 1000
const BRAIN = join(HOME, '.gemini', 'antigravity-cli', 'brain')
const IMAGE = /\.(jpe?g|png|webp)$/i
const MAX_ARG = 8000 // Windows caps a command line at about 32,000 characters

export const hideEmails = text => String(text ?? '').replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')

// Helpers never see keys that happen to be in the environment.
export const cleanEnv = (extra = {}, keep = () => false) => {
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (/KEY|TOKEN|SECRET|PASSW|CREDENTIAL/i.test(k) && !keep(k)) delete env[k]
  return { ...env, ...extra }
}

export const scratch = name => mkdtempSync(join(tmpdir(), `helper-${name}-`))
export const drop = dir => rmSync(dir, { recursive: true, force: true, maxRetries: 3 })

// ---------- Antigravity ----------

// Passed with --settings, so it holds for this run only and the user's own Antigravity stays as it is.
// Its MCP servers still start (only a global switch stops that), but every MCP tool is denied: Chrome DevTools and GitHub
// would act as the user.
export const agySettings = ({ commands = false } = {}) => JSON.stringify({
  allowNonWorkspaceAccess: false,
  enableTerminalSandbox: true,
  permissions: {
    allow: commands
      ? ['read_url(*)', 'command(regex:(node|npm|npx|pnpm|yarn|bun|uv|uvx|python|pytest|vitest|jest|tsc|eslint|prettier|ls|dir|cat|rg|Get-ChildItem|Get-Content|Select-String|Test-Path)( .*)?)', 'command(regex:git (status|diff|log|show)( .*)?)']
      : ['read_url(*)'],
    deny: [
      'mcp(*)', 'execute_url(*)',
      ...(commands ? ['command(regex:(gh|helper|agy|claude|codex|grok|copilot)( .*)?)', 'command(regex:git (push|commit|remote|config)( .*)?)'] : ['command(*)']),
      'read_file(.env)', 'read_file(.env.*)',
      ...['.ssh', '.aws', '.codex', '.grok', '.copilot', '.claude/helpers/config.json', '.gemini/oauth_creds.json'].map(p => `read_file(${HOME.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')}/${p})`),
    ],
    ask: [],
  },
})

// One run at a time, and not more than a day's worth: the terms ban unattended loops.
const agyLock = (dataDir, runsToday) => {
  if (runsToday >= AGY_DAILY_LIMIT) throw new Error(`Antigravity already ran ${runsToday} times in 24 hours; that looks like a loop, so it stops here`)
  const lock = join(dataDir, 'agy.lock')
  if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > AGY_LOCK_STALE_MS) drop(lock)
  mkdirSync(dataDir, { recursive: true })
  try {
    mkdirSync(lock)
  } catch {
    throw new Error('Antigravity is already running for another job; wait for it, never run two at once')
  }
  return () => drop(lock)
}

export const agyArgs = ({ prompt, mode, model, commands, timeoutS }) => [
  '-p', prompt, '--mode', mode, '--model', model, '--output-format', 'json', '--print-timeout', `${timeoutS}s`,
  '--sandbox', '--settings', agySettings({ commands }),
]

export const runAgy = ({ dir, prompt, mode = 'plan', model = 'gemini-helium-high', commands = false, timeoutS = 290, dataDir, runsToday = 0 }) => {
  let text = prompt
  if (prompt.length > MAX_ARG) {
    writeFileSync(join(dir, 'PROMPT.md'), prompt)
    text = 'Read PROMPT.md in this folder in full and do exactly what it says. Put your whole answer in your reply, not in a file.'
  }
  const unlock = agyLock(dataDir, runsToday)
  try {
    const run = spawnSync('agy', agyArgs({ prompt: text, mode, model, commands, timeoutS }), {
      cwd: dir, env: cleanEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      timeout: (timeoutS + 60) * 1000, maxBuffer: 64 * 1024 * 1024,
    })
    const result = parseAgy(run)
    return { ...result, denied: [...result.denied, ...refusals(result.conversationId)], servedBy: `agy:${model}` }
  } finally {
    unlock()
  }
}

// An action refused by a deny rule is not in denied_actions (agy 1.6.1), only in the conversation's own record.
export const refusals = (conversationId, brain = BRAIN) => {
  const file = join(brain, String(conversationId), '.system_generated', 'logs', 'transcript.jsonl')
  if (!conversationId || !existsSync(file)) return []
  return [...new Set(readFileSync(file, 'utf8').match(/Permission denied for \w+\([^)"]{0,200}\)/g) ?? [])].map(s => s.slice(22))
}

// A refused action still reports success, so what was refused always goes back to Claude.
export const parseAgy = ({ status, stdout, stderr, error }) => {
  let json = {}
  try {
    json = JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1))
  } catch {}
  const answer = String(json.response ?? '').trim()
  const cutShort = json.finished_reason ? `it stopped early (${json.finished_reason})` : ''
  const failed = error?.message || json.error || cutShort || (status === 0 ? '' : `exit ${status}`)
  return {
    status,
    answer,
    denied: json.denied_actions ?? [],
    conversationId: json.conversation_id,
    error: failed ? hideEmails(`${typeof failed === 'string' ? failed : JSON.stringify(failed)} ${String(stderr ?? '').trim().slice(-400)}`).trim() : '',
  }
}

// Pictures land in Antigravity's own folder for that conversation (or for a subagent it started), always as a JPG.
export const findImages = (conversationId, sinceMs, brain = BRAIN) => {
  if (!conversationId) return []
  const own = join(brain, conversationId)
  const subs = join(own, '.system_generated', 'subagents')
  const ids = existsSync(subs) ? readdirSync(subs).map(f => basename(f, '.json')) : []
  return [own, ...ids.map(id => join(brain, id))]
    .filter(d => existsSync(d))
    .flatMap(d => readdirSync(d).filter(f => IMAGE.test(f)).map(f => join(d, f)))
    .filter(f => statSync(f).mtimeMs >= sinceMs)
    .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs)
}

// Never overwrites: a taken name gets the next free number.
export const copyImages = (files, outDir, name) => {
  mkdirSync(outDir, { recursive: true })
  let n = 0
  return files.map(f => {
    let to
    do to = join(outDir, `${name}-${++n}${extname(f).toLowerCase()}`)
    while (existsSync(to))
    copyFileSync(f, to)
    return to
  })
}

// ---------- Codex ----------

export const askCodex = ({ dir, prompt, model }) => {
  const last = join(dir, 'answer.md')
  const args = ['exec', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '--color', 'never', '-C', dir, '-o', last]
  if (model) args.push('-m', model)
  args.push('-')
  // codex is a .cmd shim on Windows, so it needs a shell, and then Node leaves the quoting to us.
  const win = process.platform === 'win32'
  const run = spawnSync('codex', win ? args.map(a => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)) : args, {
    cwd: dir, env: cleanEnv(), input: prompt, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], shell: win, windowsHide: true,
    timeout: 9 * 60 * 1000, maxBuffer: 64 * 1024 * 1024,
  })
  const answer = existsSync(last) ? readFileSync(last, 'utf8').trim() : ''
  return { status: run.status, answer, denied: [], error: run.status === 0 ? '' : hideEmails(run.error?.message || (run.stderr || '').trim().slice(-600)), servedBy: `codex:${model ?? 'default'}` }
}

// ---------- Grok ----------

const GROK_HOME = process.env.GROK_HOME || join(HOME, '.grok')
export const grokExe = () => {
  const exe = join(GROK_HOME, 'bin', 'grok.exe')
  return existsSync(exe) ? exe : 'grok'
}
// A sealed, empty home: otherwise Grok imports ~/.claude, ~/.agents and ~/.cursor, and with them the user's permission rules.
export const grokEnv = () => {
  const isoHome = join(process.env.LOCALAPPDATA || tmpdir(), 'grok-iso-home')
  mkdirSync(isoHome, { recursive: true })
  return {
    HOME: isoHome, USERPROFILE: isoHome, GROK_HOME,
    GROK_TELEMETRY_ENABLED: 'false', GROK_TELEMETRY_TRACE_UPLOAD: 'false', GROK_DISABLE_AUTOUPDATER: '1',
    GROK_WEB_FETCH: '0', GROK_SUBAGENTS: '0', GROK_MEMORY: '0', GROK_SANDBOX: 'workspace',
  }
}

// A text question: Grok may only read the empty folder it runs in.
export const askGrok = ({ dir, prompt, model }) => {
  const file = join(dir, 'PROMPT.md')
  writeFileSync(file, prompt)
  const args = ['--prompt-file', file, '--tools', 'read_file', '--disallowed-tools', 'search_tool,use_tool,run_terminal_command',
    '--deny', 'run_terminal_command', '--sandbox', 'workspace', '--disable-web-search', '--no-memory', '--no-subagents', '--no-plan']
  if (model) args.push('--model', model)
  const run = spawnSync(grokExe(), args, {
    cwd: dir, env: cleanEnv(grokEnv()), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    timeout: 9 * 60 * 1000, maxBuffer: 64 * 1024 * 1024,
  })
  return { status: run.status, answer: (run.stdout || '').trim(), denied: [], error: run.status === 0 ? '' : hideEmails(run.error?.message || (run.stderr || '').trim().slice(-600)), servedBy: `grok:${model ?? 'default'}` }
}

// ---------- allowances ----------

const newestFile = dir => {
  let best = null
  const visit = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) visit(p)
      else if (e.name.endsWith('.jsonl')) {
        const t = statSync(p).mtimeMs
        if (!best || t > best.t) best = { p, t }
      }
    }
  }
  if (existsSync(dir)) visit(dir)
  return best?.p
}

// What is left, as plain lines. Grok can't report its plan, so its runs are counted from our own log.
export const allowances = log => {
  const lines = []
  const agy = spawnSync('agy', ['usage'], { encoding: 'utf8', windowsHide: true, timeout: 60000, env: cleanEnv() })
  lines.push(`Antigravity: ${hideEmails(agy.stdout).trim().replace(/\s*\n\s*/g, '; ').replace(/\t/g, ' ') || 'allowance unknown'}`)
  let codex = 'allowance unknown'
  try {
    const text = readFileSync(newestFile(join(process.env.CODEX_HOME || join(HOME, '.codex'), 'sessions')), 'utf8')
    const { primary } = JSON.parse(`{${text.match(/"rate_limits":\{.*?"primary":\{[^}]*\}/g).pop().match(/"primary":\{[^}]*\}/)[0]}}`)
    codex = `${100 - primary.used_percent}% of ${Math.round(primary.window_minutes / 1440)} days left at its last run, resets ${new Date(primary.resets_at * 1000).toISOString().slice(0, 10)}`
  } catch {}
  lines.push(`ChatGPT (Codex): ${codex}`)
  const week = log.filter(e => Date.now() - Date.parse(e.ts) < 7 * DAY_MS)
  lines.push(`Grok: ${week.filter(isGrok).length} runs this week (it can't show what is left)`)
  return lines
}
const isGrok = e => e.grok === true || /^grok:/.test(e.servedBy ?? e.model ?? '')
export const agyRunsToday = log => log.filter(e => e.agy === true && Date.now() - Date.parse(e.ts) < DAY_MS).length
