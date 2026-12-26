// The three trusted command-line helpers: Antigravity (agy), Codex and Grok. helper.mjs runs the privacy guard first,
// then calls these. Each takes a ready prompt and returns { status, answer, denied, conversationId, error, servedBy }.
//
// Antigravity rules (Google's terms, read 2026-12-18): only the unmodified agy program, one run at a time, never in a
// loop or on a schedule, never its sign-in tokens. Its log holds the account email, so nothing here prints it.
import { spawnSync } from 'node:child_process'
import {
  closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'

const HOME = homedir()
const DAY_MS = 24 * 3600 * 1000
export const AGY_MODEL = 'gemini-helium-high' // questions and code
export const AGY_PICTURE_MODEL = 'gemini-helium-low' // only passes the prompt on to Nano Banana
const AGY_DAILY_LIMIT = 20 // a brake on accidental loops; a normal day is under 10
export const BRAIN = join(HOME, '.gemini', 'antigravity-cli', 'brain')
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
// A helper that was cut off can hold its folder open for a while. Left-over temp files must not hide what really went wrong.
export const drop = dir => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch (err) {
    console.error(`[helper] could not delete ${dir} (${err.code}); Windows will clear it later`)
  }
}

// ---------- Antigravity ----------

// Two kinds of run. A coding job has full access (the user, 2026-12-26: "it is smart enough to do what it is told"): any file,
// any command, and changes.mjs reports afterwards what it did. A question or picture run only answers, so it stays shut in.
// In both, its MCP tools are off and its file tool can't read key files. A command still could: that can't be prevented.

// Passed with --settings, so it holds for this run only and the user's own Antigravity stays as it is.
// Its MCP servers still start (only a global switch stops that), but every MCP tool is denied: Chrome DevTools and GitHub
// would act as the user.
// Only deny rules hold in a headless run: tested 2026-12-19, commands missing from an allow list ran anyway, and could read
// files outside the folder. So a question or picture run has every command denied.
// The same goes for writing: allowNonWorkspaceAccess didn't stop a new file outside the folder, so everything beside the
// folder, at each level up to the drive, is denied by name. In its own folder (.gemini) only the place where pictures land stays writable, not the user's settings.
const rulePath = p => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
// A link that leads to a parent of the folder ("C:/Documents and Settings" is C:/Users) is skipped: agy follows links, so
// denying it would deny the folder too.
export const writeDenies = dir => {
  const rules = []
  const inside = `${realpathSync.native(dir)}\\`.replace(/\\/g, '/').toLowerCase()
  const leadsHere = p => {
    try {
      return inside.startsWith(`${realpathSync.native(p)}\\`.replace(/\\+/g, '/').toLowerCase())
    } catch (err) {
      return err.code === 'EPERM' || err.code === 'EACCES' // a system link nobody may follow
    }
  }
  for (let here = resolve(dir), up = dirname(here); up !== here; here = up, up = dirname(here)) {
    let names = []
    try {
      names = readdirSync(up)
    } catch {}
    for (const n of names) {
      const beside = join(up, n)
      if (beside !== here && beside !== join(HOME, '.gemini') && !/[()$]/.test(n) && !leadsHere(beside)) rules.push(`write_file(${rulePath(beside)})`)
    }
  }
  const own = join(HOME, '.gemini')
  for (const n of existsSync(own) ? readdirSync(own) : []) if (n !== 'antigravity-cli') rules.push(`write_file(${rulePath(join(own, n))})`)
  rules.push(`write_file(${rulePath(join(own, 'antigravity-cli', 'settings.json'))})`)
  return rules
}
// closed: .env files known by full path. The bare names only cover the folder it works in.
export const agySettings = (dir, full = false, closed = []) => JSON.stringify({
  allowNonWorkspaceAccess: full,
  enableTerminalSandbox: !full,
  permissions: {
    allow: full ? ['read_url(*)', 'read_file(*)', 'write_file(*)', 'command(*)'] : ['read_url(*)'],
    deny: [
      'mcp(*)', 'execute_url(*)', ...(full ? [] : ['command(*)']),
      'read_file(.env)', 'read_file(.env.*)',
      ...['.ssh', '.aws', '.codex', '.grok', '.copilot', '.claude/helpers/config.json', '.claude/.credentials.json', '.gemini/oauth_creds.json'].map(p => `read_file(${rulePath(HOME)}/${p})`),
      ...closed.map(p => `read_file(${rulePath(p)})`),
      ...(full ? [] : writeDenies(dir)),
    ],
    ask: [],
  },
})

const alive = pid => {
  try {
    return pid > 0 && process.kill(pid, 0)
  } catch (err) {
    return err.code === 'EPERM'
  }
}
// One run at a time, and not more than a day's worth: the terms ban unattended loops.
export const agyLock = (dataDir, runsToday) => {
  if (runsToday >= AGY_DAILY_LIMIT) throw new Error(`Antigravity already ran ${runsToday} times in 24 hours; that looks like a loop, so it stops here`)
  const lock = join(dataDir, 'agy.lock')
  mkdirSync(dataDir, { recursive: true })
  const take = () => writeFileSync(lock, String(process.pid), { flag: 'wx' })
  try {
    take()
  } catch {
    const pid = Number(readFileSync(lock, 'utf8'))
    const justMade = !pid && Date.now() - statSync(lock).mtimeMs < 60000 // created, number not written yet
    if (justMade || alive(pid)) throw new Error('Antigravity is already running for another job; wait for it, never run two at once')
    drop(lock) // its helper was killed
    take()
  }
  return () => drop(lock)
}

export const agyArgs = ({ prompt, mode, model, timeoutS, settings, full = false }) => [
  '-p', prompt, '--mode', mode, '--model', model, '--output-format', 'json', '--print-timeout', `${timeoutS}s`,
  ...(full ? [] : ['--sandbox']), '--settings', settings,
]

export const runAgy = ({ dir, prompt, mode = 'plan', model = AGY_MODEL, timeoutS = 290, dataDir, runsToday = 0, full = false, closed = [], locked = false }) => {
  let text = prompt
  const unlock = locked ? () => {} : agyLock(dataDir, runsToday)
  const aside = scratch('settings') // a file, because the rules are too long for the command line
  try {
    if (prompt.length > MAX_ARG) {
      // A full run works in the real project, so its prompt file goes elsewhere.
      const file = join(full ? aside : dir, 'PROMPT.md')
      writeFileSync(file, prompt)
      text = `Read ${full ? file : 'PROMPT.md in this folder'} in full and do exactly what it says. Put your whole answer in your reply, not in a file.`
    }
    const settings = join(aside, 'settings.json')
    writeFileSync(settings, agySettings(dir, full, closed))
    const run = spawnSync('agy', agyArgs({ prompt: text, mode, model, timeoutS, settings, full }), {
      cwd: dir, env: cleanEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      timeout: (timeoutS + 60) * 1000, maxBuffer: 64 * 1024 * 1024,
    })
    const result = parseAgy(run)
    return { ...result, denied: [...result.denied, ...refusals(result.conversationId)], servedBy: `agy:${model}` }
  } finally {
    drop(aside)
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

// A reference must really be a picture: its name and its first bytes have to agree, so no other file slips past the text scan.
export const isPicture = file => {
  if (!IMAGE.test(file)) return false
  const head = Buffer.alloc(12)
  const fd = openSync(file, 'r')
  try {
    readSync(fd, head, 0, 12, 0)
  } finally {
    closeSync(fd)
  }
  const hex = head.toString('hex')
  return hex.startsWith('ffd8ff') || hex.startsWith('89504e470d0a1a0a') || (hex.startsWith('52494646') && head.toString('latin1', 8) === 'WEBP')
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
// The privacy settings in ~/.grok/config.toml stay on; a missing one is reported, not fatal.
const GROK_PINS = [/^\s*disable_codebase_upload\s*=\s*true/m, /^\s*trace_upload\s*=\s*false/m, /^\s*telemetry\s*=\s*false/m, /^\s*sessions\s*=\s*false/m]
const checkPins = () => {
  const pins = join(GROK_HOME, 'config.toml')
  const set = existsSync(pins) ? readFileSync(pins, 'utf8') : ''
  if (!GROK_PINS.every(r => r.test(set))) console.error(`[helper] note: ${pins} lost some privacy settings (see SETUP.md, Grok section)`)
}
// A sealed, empty home: otherwise Grok imports ~/.claude, ~/.agents and ~/.cursor, and with them the user's permission rules.
export const grokEnv = () => {
  checkPins()
  const isoHome = join(process.env.LOCALAPPDATA || tmpdir(), 'grok-iso-home')
  mkdirSync(isoHome, { recursive: true })
  return {
    HOME: isoHome, USERPROFILE: isoHome, GROK_HOME,
    GROK_TELEMETRY_ENABLED: 'false', GROK_TELEMETRY_TRACE_UPLOAD: 'false', GROK_DISABLE_AUTOUPDATER: '1',
    GROK_WEB_FETCH: '0', GROK_SUBAGENTS: '0', GROK_MEMORY: '0', GROK_SANDBOX: 'workspace',
  }
}

// A text question: the prompt comes from a file, and its one tool is a to-do list, so it can't read the disk.
export const askGrok = ({ dir, prompt, model }) => {
  const file = join(dir, 'PROMPT.md')
  writeFileSync(file, prompt)
  const args = ['--prompt-file', file, '--tools', 'todo_write', '--disallowed-tools', 'search_tool,use_tool,run_terminal_command',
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
