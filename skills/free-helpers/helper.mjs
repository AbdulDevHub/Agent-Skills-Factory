// Hands jobs to free models through the FreeLLMAPI hub, behind a privacy guard. Data lives in ~/.claude/helpers.
//   helper ask [--model smart|fast|gemini|<id>] [--file f]... [--system s] [--out f] [--strict] "prompt"   ("-" reads stdin)
//     a pinned model that is rate-limited or failing falls back to "auto" unless --strict
//   helper ask --agy|--codex|--grok [--file f]... "prompt"     the same, answered by a trusted helper (Antigravity, ChatGPT, Grok)
//   helper image --out <folder> [--name n] [--count 1-4] [--ref picture]... "prompt"   Nano Banana pictures through Antigravity
//     follows ~/.claude/helpers/picture-rules.mjs when there is one; --print only checks the prompt and prints it with the rules, to paste by hand
//   helper code [--model <id>] [--gh|--grok|--codex] "task"  a coding agent edits a history-free copy of HEAD, prints a diff
//     untrusted (free hub models via Copilot) and --grok: file tools only; --codex, --gh: web, skills, MCPs, commands
//   helper code --agy "task"   Antigravity works in the real project with full access; prints everything it changed or ran, and how to undo it
//   helper code --list | --clean <id>
//   helper handoff [--file f]... [--inline] [--copy] "task"   prompt file for the user to paste into Antigravity
//   helper handoff --check <id>
//   helper models [--check [--force] [--quiet] | --check --all]  list hub models / weekly watch for new ones; --all also asks
//     Antigravity, ChatGPT and Grok (the Toolbox's Scan now runs it). Changes become one row in the Upgrades inbox
//   helper models --test [id]...                              four small questions to each hub model your keys can use
//   helper guard [--trusted] <path|->...                      dry-run the privacy guard (untrusted tier unless --trusted)
//   helper setkey [key]                                       save the hub's unified key (default: from clipboard)
//   helper status                                             hub, guard, and what is left of each helper's allowance
// A lone "--" ends the flags, so a prompt may start with "--".
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { NOT_COVERED, actions, between, conversationsSince, dropPoints, savePoint, split, startWatch, summarise, undoCommand, watched } from './changes.mjs'
import { NAMES, TESTS, agyIds, codexIds, grokIds, modelChanges } from './models.mjs'
import {
  AGY_MODEL, AGY_PICTURE_MODEL, BRAIN, agyArgs, agyLock, agyRunsToday, allowances, askCodex, askGrok, cleanEnv, copyImages, drop, findImages, grokEnv, grokExe, isPicture, runAgy, scratch,
} from './vendors.mjs'

const HOME = homedir()
const TESTING = process.env.HELPER_TEST === '1'
// HELPER_DATA / HELPER_INBOX override the defaults only when HELPER_TEST=1. The blocklist never moves.
const DATA = (TESTING && process.env.HELPER_DATA) || join(HOME, '.claude', 'helpers')
const BLOCKLIST = join(HOME, '.claude', 'helpers', 'blocklist.txt')
const CONFIG = join(DATA, 'config.json')
const STATE = join(DATA, 'state.json')
const SNAPSHOT = join(DATA, 'models-snapshot.json')
const INBOX = (TESTING && process.env.HELPER_INBOX) || join(HOME, '.claude', 'skills', 'upgrade', 'inbox.mjs')
const RUNS = join(DATA, 'runs')
const WEEK_MS = 7 * 24 * 3600 * 1000
const MARKER = '.no-free-helpers'

const DEFAULTS = {
  hubUrl: '', // empty = the FreeLLMAPI desktop port (its config.json, else 31415)
  hubKey: '', // or FREELLMAPI_KEY
  hubApp: join(process.env.LOCALAPPDATA ?? '', 'Programs', 'freellmapi-desktop', 'FreeLLMAPI.exe'),
  aliases: { smart: 'auto:smart', fast: 'auto:fast', gemini: 'gemini-3.8-flash', embed: 'nomic-embed-text' },
  codeModel: 'auto:smart',
  maxPromptTokens: 100000,
  maxOutputTokens: 8000,
}

const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}
const writeJson = (file, value) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}
const userCfg = readJson(CONFIG, {})
const cfg = { ...DEFAULTS, ...userCfg, aliases: { ...DEFAULTS.aliases, ...userCfg.aliases } }
if (process.env.FREELLMAPI_URL) cfg.hubUrl = process.env.FREELLMAPI_URL
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)
const say = msg => console.error(`[helper] ${msg}`)
const fail = msg => {
  say(msg)
  process.exit(1)
}
const log = entry => {
  mkdirSync(DATA, { recursive: true })
  appendFileSync(join(DATA, 'log.jsonl'), `${JSON.stringify({ ts: new Date().toISOString(), cwd: process.cwd(), ...entry })}\n`)
}

// A line when a call starts and one when it ends, however it ends, so AI Village can show it while it runs.
// Never the prompt. log.jsonl stays the record that usage is counted from.
const live = (ai, cmd, model) => {
  const id = randomBytes(6).toString('hex')
  const put = entry => {
    try {
      mkdirSync(DATA, { recursive: true })
      appendFileSync(join(DATA, 'live.jsonl'), `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`)
    } catch {} // only for show: never a reason for a call to fail
  }
  put({ event: 'start', id, ai, cmd, model, cwd: process.cwd(), session: process.env.CLAUDE_CODE_SESSION_ID, pid: process.pid })
  process.on('exit', () => put({ event: 'end', id }))
}

const readLog = () => {
  const file = join(DATA, 'log.jsonl')
  return (existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []).filter(Boolean).map(readJsonLine).filter(Boolean)
}
const readJsonLine = line => {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

// ---------- privacy guard ----------

// "~/x" and Git Bash's "/c/x" both become real Windows paths.
const fixPath = p => {
  const home = p.replace(/^~(?=$|[\\/])/, HOME)
  return process.platform === 'win32' ? home.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:') : home
}
const norm = p => resolve(fixPath(p)).replace(/\\/g, '/').toLowerCase()
// * and [abc] classes work; everything else is literal.
const globRe = g => g.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '[^/]*')

// Missing blocklist = guard refuses everything (fails closed).
// Lines after "[untrusted-only]" apply only to untrusted helpers; trusted helpers (Codex, Copilot --gh, Antigravity, Grok)
// get the entries before it (secrets, keys, the user's email) and the .no-free-helpers marker.
// An unknown [section] also fails closed (the guard refuses everything) instead of crashing every command.
const loadBlocklist = trusted => {
  try {
    return parseBlocklist(trusted)
  } catch (err) {
    say(`privacy guard off: ${err.message}; every helper call will be refused`)
    return null
  }
}
const parseBlocklist = trusted => {
  if (!existsSync(BLOCKLIST)) return null
  const rules = { paths: [], names: [], allow: [], texts: [] }
  let untrustedOnly = false
  for (const raw of readFileSync(BLOCKLIST, 'utf8').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (/^\[untrusted-only\]$/i.test(line)) { untrustedOnly = true; continue }
    if (/^\[all\]$/i.test(line)) { untrustedOnly = false; continue }
    if (/^\[.*\]$/.test(line)) throw new Error(`unknown blocklist section ${line}`)
    if (trusted && untrustedOnly) continue
    if (line.startsWith('text:')) rules.texts.push(line.slice(5).trim().toLowerCase())
    else if (line.startsWith('!')) rules.allow.push(new RegExp(`^${globRe(line.slice(1).toLowerCase())}$`))
    else if (line.includes('/')) rules.paths.push([line, new RegExp(`^${globRe(norm(line))}(/|$)`)])
    else rules.names.push([line, new RegExp(`^${globRe(line.toLowerCase())}$`)])
  }
  return rules
}
const TIERS = { untrusted: loadBlocklist(false), trusted: loadBlocklist(true) }

// Names only: never echo the matched secret.
const SECRETS = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['OpenAI/OpenRouter-style key', /\bsk-(?:or-v1-|proj-|ant-)?[A-Za-z0-9_-]{20,}/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Groq key', /\bgsk_[A-Za-z0-9]{20,}/],
  ['Cerebras key', /\bcsk-[A-Za-z0-9]{20,}/],
  ['NVIDIA key', /\bnvapi-[A-Za-z0-9_-]{20,}/],
  ['FreeLLMAPI key', /\bfreellmapi-[A-Za-z0-9_-]{16,}/],
  ['AWS key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['credentials in a URL', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s/@]{6,}@/i],
  ['hard-coded secret', /\b(?:api[_-]?key|secret|token|passw(?:or)?d)\b\s*[:=]\s*['"][^'"\s]{12,}['"]/i],
  ['.env-style secret', /^\s*(?:export\s+)?[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD)[A-Z0-9_]*\s*=\s*[^\s'"$]{12,}\s*$/m],
]

// Windows aliases that open a file under another spelling: trailing dot/space, streams (a:b), 8.3 names (PROGRA~1).
const oddSegment = s => /[. ]$/.test(s) || /~\d/.test(s) || s.includes(':')

const pathProblem = (p, RULES) => {
  const variants = [norm(p)]
  try {
    variants.push(realpathSync.native(resolve(fixPath(p))).replace(/\\/g, '/').toLowerCase())
  } catch {}
  for (const n of new Set(variants)) {
    if (n.startsWith('//')) return 'network or \\\\?\\ paths are not allowed'
    for (const [entry, re] of RULES.paths) if (re.test(n)) return `under blocked path "${entry}"`
    const parts = n.split('/')
    if (parts.slice(1).some(s => s && oddSegment(s))) return 'unusual Windows path spelling'
    for (const [entry, re] of RULES.names) {
      if (parts.some(s => re.test(s) && !RULES.allow.some(a => a.test(s)))) return `name matches "${entry}"`
    }
    let dir = existsSync(n) && statSync(n).isDirectory() ? n : dirname(n)
    for (;;) {
      if (existsSync(join(dir, MARKER))) return `${dir} has a ${MARKER} marker`
      const up = dirname(dir)
      if (up === dir) break
      dir = up
    }
  }
  return null
}
const textProblem = (text, RULES) => {
  for (const [name, re] of SECRETS) if (re.test(text)) return `looks like it contains a ${name}`
  const lower = text.toLowerCase()
  for (const t of RULES.texts) if (lower.includes(t)) return `contains blocked text "${t}"`
  return null
}

// Throws one error listing every problem, so Claude can fix them all at once.
// tier: 'untrusted' (default, full list) or 'trusted' (secrets only).
const guard = ({ paths = [], texts = [], tier = 'untrusted' }) => {
  const RULES = TIERS[tier]
  if (!RULES) throw new Error(`Blocked: ${BLOCKLIST} is missing, so the privacy guard refuses everything`)
  const problems = []
  for (const p of paths) {
    const why = pathProblem(p, RULES)
    if (why) problems.push(`${p}: ${why}`)
  }
  for (const [label, text] of texts) {
    const why = textProblem(text, RULES)
    if (why) problems.push(`${label}: ${why}`)
  }
  if (problems.length) throw new Error(`Blocked by the privacy guard:\n  - ${problems.slice(0, 20).join('\n  - ')}${problems.length > 20 ? `\n  - …and ${problems.length - 20} more` : ''}`)
}

const MAX_FILE = 200_000
const MAX_TOTAL = 600_000
const readFiles = files => {
  let total = 0
  return files.map(f => {
    if (statSync(fixPath(f)).isDirectory()) throw new Error(`${f} is a folder; pass files one by one`)
    const text = readFileSync(fixPath(f), 'utf8')
    if (text.includes('\0')) throw new Error(`${f} looks binary`)
    if (text.length > MAX_FILE) throw new Error(`${f} is ${text.length} chars (max ${MAX_FILE}); split it`)
    total += text.length
    if (total > MAX_TOTAL) throw new Error(`files add up to more than ${MAX_TOTAL} chars; split the job`)
    return [f, text]
  })
}

// ---------- hub ----------

const anyKey = () => process.env.FREELLMAPI_KEY || cfg.hubKey
// Only a real OpenAI-style /models answer counts, so the key never goes to some other local server.
const isHub = async base => {
  try {
    const key = anyKey()
    const res = await fetch(`${base}/models`, {
      headers: key ? { authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(2000),
    })
    if (!key) return res.status === 401
    return res.ok && Array.isArray((await res.json()).data)
  } catch {
    return false
  }
}
const findHub = async () => {
  if (cfg.hubUrl) {
    const base = cfg.hubUrl.replace(/\/$/, '')
    return (await isHub(base)) ? base : null
  }
  const ports = [readJson(join(process.env.APPDATA ?? '', 'FreeLLMAPI', 'config.json'), {}).port, 31415]
  for (const port of new Set(ports.filter(Boolean))) {
    const base = `http://127.0.0.1:${port}/v1`
    if (await isHub(base)) return base
  }
  return null
}
const ensureHub = async () => {
  let base = await findHub()
  if (base) return base
  if (!existsSync(cfg.hubApp)) throw new Error(`FreeLLMAPI is not running and not installed at ${cfg.hubApp}`)
  say('starting FreeLLMAPI…')
  spawn(cfg.hubApp, [], { detached: true, stdio: 'ignore' }).unref()
  for (let i = 0; i < 30 && !base; i++) {
    await new Promise(r => setTimeout(r, 1000))
    base = await findHub()
  }
  if (!base) throw new Error('FreeLLMAPI did not answer within 30s (is the key right? helper setkey)')
  return base
}
const hubKey = () => {
  const key = anyKey()
  if (!key) throw new Error('No hub key yet. Click the FreeLLMAPI tray icon → Copy Key, then run: helper setkey')
  return key
}
const hubFetch = async (base, path, init = {}) => {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${hubKey()}`, 'content-type': 'application/json', ...init.headers },
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`hub ${path} → ${res.status}: ${text.slice(0, 500)}`)
  return { json: JSON.parse(text), routed: res.headers.get('x-routed-via') }
}
const modelFor = name => cfg.aliases[name] ?? name

// ---------- args ----------

const parse = (argv, valueFlags) => {
  const flags = { file: [] }
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') {
      rest.push(...argv.slice(i + 1))
      break
    }
    if (!a.startsWith('--')) {
      rest.push(a)
      continue
    }
    const name = a.slice(2)
    if (!valueFlags.includes(name)) {
      flags[name] = true
      continue
    }
    const value = argv[++i]
    if (value === undefined) fail(`--${name} needs a value`)
    if (name === 'file') flags.file.push(value)
    else if (name === 'ref') (flags.refs ??= []).push(value)
    else flags[name] = value
  }
  return { flags, rest }
}
const promptFrom = rest => {
  const p = rest.join(' ')
  return p === '-' ? readFileSync(0, 'utf8') : p
}

// ---------- commands ----------

const pickVendor = (flags, names) => {
  const picked = names.filter(n => flags[n])
  if (picked.length > 1) fail(`pick one of ${names.map(n => `--${n}`).join(', ')}`)
  if (flags.model !== undefined && !/^[\w.:/-]+$/.test(String(flags.model))) fail(`invalid --model "${flags.model}"`)
  return picked[0]
}

// A trusted helper answers from an empty folder. An empty or failed answer exits 1, so Claude moves on to the next helper.
const askVendor = ({ vendor, flags, prompt, text }) => {
  const rules = 'Answer in your reply only. Do not create or change files and do not run commands.'
  const full = `${text}\n\n${rules}`
  if (process.env.HELPER_DRY_RUN) return console.log(JSON.stringify({ vendor, chars: full.length }))
  const dir = scratch(vendor)
  let run
  try {
    say(`asking ${vendor}…`)
    live({ agy: 'antigravity', codex: 'chatgpt', grok: 'grok' }[vendor], 'ask')
    if (vendor === 'agy') run = runAgy({ dir, prompt: full, model: flags.model, dataDir: DATA, runsToday: agyRunsToday(readLog()) })
    else run = (vendor === 'codex' ? askCodex : askGrok)({ dir, prompt: full, model: flags.model })
  } finally {
    drop(dir)
  }
  log({ cmd: 'ask', [vendor]: true, servedBy: run.servedBy, exit: run.status, files: flags.file.map(f => resolve(f)), inChars: full.length, outChars: run.answer.length, task: prompt.slice(0, 80) })
  if (run.denied.length) say(`denied actions: ${JSON.stringify(run.denied).slice(0, 600)}`)
  if (run.error || !run.answer) {
    if (run.answer) process.stdout.write(`${run.answer}\n`)
    fail(`${vendor} ${run.error ? `failed: ${run.error}` : 'gave an empty answer'}; use the next helper`)
  }
  if (flags.out) writeFileSync(fixPath(flags.out), `${run.answer}\n`)
  else process.stdout.write(`${run.answer}\n`)
  say(`answered by ${run.servedBy}${flags.out ? ` → ${flags.out}` : ''}`)
}

// The owner's own limits on what a picture may show: { RULES, HINT, problems(text) }. A rules file that is there but broken
// stops the command, so a picture is never made without its limits.
const pictureRules = async () => {
  const file = join(DATA, 'picture-rules.mjs')
  return existsSync(file) ? import(pathToFileURL(file).href) : { RULES: '', HINT: '', problems: () => [] }
}

// Nano Banana pictures. Several at once in one run cost about as much allowance as one.
const image = async argv => {
  const { flags, rest } = parse(argv, ['out', 'name', 'count', 'ref', 'model'])
  const prompt = promptFrom(rest)
  const refs = flags.refs ?? []
  const count = Number(flags.count ?? 1)
  if (!prompt.trim() || !(flags.out || flags.print)) fail('usage: helper image --out <folder>|--print [--name n] [--count 1-4] [--ref picture]... "prompt"')
  if (!Number.isInteger(count) || count < 1 || count > 4) fail('--count is 1 to 4')
  const name = flags.name ?? 'image'
  if (!/^[\w-]+$/.test(name)) fail('--name may hold letters, numbers, - and _ only')
  pickVendor(flags, [])
  guard({ paths: [process.cwd(), ...refs], texts: [['prompt', prompt]], tier: 'trusted' })
  for (const r of refs) if (!isPicture(fixPath(r))) fail(`${r} is not a JPG, PNG or WebP picture`)
  const limits = await pictureRules()
  const broken = limits.problems(prompt)
  if (broken.length) fail(`the picture rules don't allow: ${broken.join(', ')}. Reword the prompt: ${limits.HINT}`)
  if (flags.print) return console.log([prompt, limits.RULES].filter(Boolean).join('\n\n'))
  const dir = scratch('image')
  const started = Date.now()
  let run
  let saved = []
  try {
    const names = refs.map((r, i) => {
      const to = `ref-${i + 1}-${basename(fixPath(r)).replace(/[^\w.-]/g, '_')}`
      copyFileSync(fixPath(r), join(dir, to))
      return to
    })
    const task = [
      `Make exactly ${count} picture${count > 1 ? 's' : ''} with your image generator (the image generation tool, or the image generator subagent if that is how you reach it). Go ahead without asking. Run no commands, and do not redo a picture that worked.`,
      names.length ? `Use these pictures in this folder as references: ${names.join(', ')}.` : '',
      prompt,
      limits.RULES,
      'When done, reply with one line per picture saying what it shows.',
    ].filter(Boolean).join('\n\n')
    if (process.env.HELPER_DRY_RUN) return console.log(JSON.stringify(agyArgs({ prompt: task, mode: 'accept-edits', model: flags.model ?? AGY_PICTURE_MODEL, timeoutS: 290, settings: 'settings.json' })))
    live('antigravity', 'image')
    say(`making ${count} picture${count > 1 ? 's' : ''} with Nano Banana…`)
    run = runAgy({ dir, prompt: task, mode: 'accept-edits', model: flags.model ?? AGY_PICTURE_MODEL, timeoutS: 120 + 90 * count, dataDir: DATA, runsToday: agyRunsToday(readLog()) })
    saved = copyImages(findImages(run.conversationId, started), resolve(fixPath(flags.out)), name)
  } finally {
    drop(dir)
  }
  log({ cmd: 'image', agy: true, servedBy: run.servedBy, exit: run.status, count, saved: saved.length, task: prompt.slice(0, 80) })
  if (run.denied.length) say(`denied actions: ${JSON.stringify(run.denied).slice(0, 600)}`)
  if (saved.length) console.log(saved.join('\n'))
  if (run.answer) say(run.answer)
  if (saved.length < count) fail(`${saved.length} of ${count} pictures arrived${run.error ? `: ${run.error}` : ''}`)
}

const ask = async argv => {
  const { flags, rest } = parse(argv, ['model', 'file', 'system', 'out', 'max-tokens'])
  const prompt = promptFrom(rest)
  if (!prompt.trim()) fail('usage: helper ask [--agy|--codex|--grok] [--model m] [--file f]... "prompt"')
  const vendor = pickVendor(flags, ['agy', 'codex', 'grok'])
  const tier = vendor ? 'trusted' : 'untrusted'
  guard({ paths: [process.cwd(), ...flags.file], tier })
  const files = readFiles(flags.file)
  guard({ texts: [['prompt', prompt], ['system', flags.system ?? ''], ...files], tier })
  if (flags.out && existsSync(fixPath(flags.out))) fail(`${flags.out} already exists; pick a new name`)
  const fileBlock = files.map(([f, t]) => `File: ${resolve(f)}\n\`\`\`\n${t}\n\`\`\``).join('\n\n')
  if (vendor) return askVendor({ vendor, flags, prompt, text: [flags.system, fileBlock, prompt].filter(Boolean).join('\n\n') })
  const messages = [
    ...(flags.system ? [{ role: 'system', content: flags.system }] : []),
    { role: 'user', content: fileBlock ? `${fileBlock}\n\n${prompt}` : prompt },
  ]
  let model = modelFor(flags.model ?? 'smart')
  const base = await ensureHub()
  live('hub', 'ask', model)
  const send = m => hubFetch(base, '/chat/completions', {
    method: 'POST',
    body: JSON.stringify({ model: m, messages, ...(flags['max-tokens'] ? { max_tokens: Number(flags['max-tokens']) } : {}) }),
  })
  let reply
  try {
    reply = await send(model)
  } catch (err) {
    // A pinned model on cooldown or failing upstream: let the router pick another one instead of giving up.
    if (model.startsWith('auto') || flags.strict || !/→ (429|502|503):/.test(err.message)) throw err
    say(`${model} unavailable (${err.message.match(/→ (\d+)/)[1]}); falling back to auto`)
    model = 'auto'
    reply = await send(model)
  }
  const { json, routed } = reply
  const answer = json.choices?.[0]?.message?.content ?? ''
  const servedBy = routed ?? json.model ?? model
  if (flags.out) writeFileSync(fixPath(flags.out), answer)
  else process.stdout.write(`${answer}\n`)
  say(`answered by ${servedBy}${flags.out ? ` → ${flags.out}` : ''}`)
  log({ cmd: 'ask', model, servedBy, files: flags.file.map(f => resolve(f)), inChars: JSON.stringify(messages).length, outChars: answer.length, task: prompt.slice(0, 80) })
}

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim()
const walk = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const full = join(dir, e.name)
  if (e.isDirectory()) return e.name === '.git' ? [] : walk(full, base)
  return [relative(base, full)]
})
const SCAN_LIMIT = 5_000_000
// Copilot's own add-on servers (browser, GitHub) would give it a way around the folder limit.
const copilotMcpNames = () => {
  const home = process.env.COPILOT_HOME || join(HOME, '.copilot')
  const file = join(home, 'mcp-config.json')
  if (!existsSync(file)) return []
  // Fail rather than run with servers we couldn't see (they would stay enabled).
  let j
  try {
    j = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    throw new Error(`can't read ${file} (${err.message}), so Copilot's MCP servers can't be switched off`)
  }
  return Object.keys(j.mcpServers ?? j)
}
// Only ever a copy under runs/: an Antigravity job has no copy, and its project must never be deleted.
const removeRun = dir => {
  if (dir && dirname(resolve(dir)) === resolve(RUNS)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}
const cleanRun = meta => {
  if (meta.agy && !meta.dir && existsSync(meta.root)) dropPoints(meta.root, meta.id)
  else removeRun(meta.dir)
}

// Grok Build (xAI). Trusted with the user's files since 2026-12-18, but it still gets file tools only: its sandbox is not
// enforced on Windows, so a shell could write anywhere. It runs headless in the history-free copy with a sealed, empty HOME
// (see grokEnv).
const runGrok = ({ id, root, dir, env, task, model }) => {
  Object.assign(env, grokEnv())
  const prompt = `${task}\n\nRules: you can only read and edit files in this folder; there is no shell. Do not try to run tests or commands. When done, reply with a short summary of what you changed and anything left undone.`
  // Headless runs can't answer approval prompts, so edits only land with --always-approve. That is safe only
  // because --tools is an allow-list of file tools: no terminal, scheduler, MCP (use_tool), image or feedback tools exist.
  // (Grok's sandbox is not enforced on Windows; it warns "no sandbox enforcement for this platform".)
  const args = ['-p', prompt, '--tools', 'read_file,search_replace,write,list_dir,grep,todo_write', '--always-approve',
    // search_tool/use_tool are always added and can reach tools outside the allow-list, so remove them too.
    '--disallowed-tools', 'search_tool,use_tool,run_terminal_command', '--deny', 'run_terminal_command', '--sandbox', 'workspace', '--disable-web-search', '--no-memory', '--no-subagents']
  if (process.env.HELPER_GROK_DEBUG) args.push('--output-format', 'streaming-json')
  if (model) args.push('--model', model)
  writeJson(join(RUNS, `${id}.json`), { id, root, dir, model: model ?? 'grok-default', grok: true, task, startedMs: Date.now() })
  if (git(['status', '--porcelain'], root)) say('note: your uncommitted changes are not in the helper copy (it starts from HEAD)')
  live('grok', 'code')
  say(`running Grok Build (${model ?? 'default model'}) in ${dir}…`)
  const run = spawnSync(grokExe(), args, { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 })
  run.model = `grok:${model ?? 'default'}`
  return run
}

// Codex CLI (OpenAI, ChatGPT free tier). TRUSTED tier: the user trusts OpenAI, so Codex gets the tools that make it strong:
// - its real HOME and ~/.codex config: skills from ~/.agents/skills, the context7 and Playwright MCPs, memories on;
// - web search and network for its commands; saved sessions on;
// - the workspace-write sandbox still limits WRITES to the throwaway copy (Claude reviews the diff, since Codex is weaker than Opus);
// - secret env vars are stripped by code() before this runs, and the trusted guard still refuses secrets in the repo.
const runCodex = ({ id, root, dir, env, task, model }) => {
  const codexHome = process.env.CODEX_HOME || join(HOME, '.codex')
  if (!existsSync(join(codexHome, 'auth.json'))) throw new Error('Codex is not logged in: the user runs `codex login` once (ChatGPT account)')
  // Windows: without windows.sandbox Codex quietly drops to read-only, and its restricted-token sandbox can't launch
  // Store app aliases (WindowsApps\pwsh.exe → "CreateProcessAsUserW failed: 5"), so hide them; it then uses Windows PowerShell.
  if (process.platform === 'win32') {
    for (const k of Object.keys(env).filter(k => /^path$/i.test(k))) {
      env[k] = env[k].split(';').filter(p => !/[\\/]WindowsApps[\\/]?\s*$/i.test(p.trim())).join(';')
    }
  }
  const last = join(RUNS, `${id}.codex-last.md`)
  const prompt = `${task}\n\nRules: make your changes in this folder (it is a throwaway copy; your diff is reviewed and applied by another agent). You may use the web, your skills and MCP tools, and run commands such as tests. Do not commit. When done, reply with a short summary of what you changed, what you checked, and anything left undone.`
  const args = ['exec', '--sandbox', 'workspace-write', '--skip-git-repo-check', '--color', 'never', '-C', dir, '-o', last,
    '-c', 'sandbox_workspace_write.network_access=true', '-c', 'web_search="live"', '-c', 'windows.sandbox="unelevated"']
  if (model) args.push('-m', model)
  args.push('-')
  writeJson(join(RUNS, `${id}.json`), { id, root, dir, model: model ?? 'codex-default', codex: true, task, startedMs: Date.now() })
  if (git(['status', '--porcelain'], root)) say('note: your uncommitted changes are not in the helper copy (it starts from HEAD)')
  live('chatgpt', 'code')
  say(`running Codex CLI (${model ?? 'default model'}) in ${dir}…`)
  // codex is a .cmd shim on Windows, so it needs shell:true; Node doesn't quote args then, so quote any with spaces or quotes.
  const winQuote = a => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)
  const shellArgs = process.platform === 'win32' ? args.map(winQuote) : args
  const run = spawnSync('codex', shellArgs, { cwd: dir, env, input: prompt, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], shell: process.platform === 'win32', timeout: 30 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 })
  if (existsSync(last)) { run.stdout = readFileSync(last, 'utf8'); rmSync(last, { force: true }) }
  run.model = `codex:${model ?? 'default'}`
  return run
}

// Antigravity in the real project, with commands and every folder open to it (the user, 2026-12-26). Nothing is held back; what
// it did is reported in full afterwards, even when the run fails half-way.
const codeAgy = ({ root, task, model }) => {
  const id = `c-${stamp()}-${randomBytes(2).toString('hex')}`
  const listed = git(['ls-files', '-co', '--exclude-standard', '-z'], root).split('\0').filter(f => f && existsSync(join(root, f)) && statSync(join(root, f)).isFile())
  const small = listed.filter(f => statSync(join(root, f)).size <= SCAN_LIMIT)
  const texts = small.map(f => [f, readFileSync(join(root, f), 'utf8')]).filter(([, t]) => !t.slice(0, 8000).includes('\0'))
  guard({ paths: listed.map(f => join(root, f)), texts, tier: 'trusted' })
  if (small.length < listed.length) say(`note: too big to check for keys: ${listed.filter(f => !small.includes(f)).slice(0, 5).join(', ')}`)
  if (process.env.HELPER_DRY_RUN) return console.log(JSON.stringify({ vendor: 'agy', root, args: agyArgs({ prompt: '<prompt>', mode: 'accept-edits', model: model ?? AGY_MODEL, timeoutS: AGY_CODE_S, settings: 'settings.json', full: true }) }))

  // Before anything else, so a job that may not run leaves no report and doesn't count.
  const unlock = agyLock(DATA, agyRunsToday(readLog()))
  try {
    live('antigravity', 'code')
    runCodeAgy({ id, root, task, model })
  } finally {
    unlock()
  }
}
const AGY_CODE_S = 25 * 60 // even a small job took over 5 minutes
const runCodeAgy = ({ id, root, task, model }) => {
  const before = savePoint(root, `${id}-before`)
  writeJson(join(RUNS, `${id}.json`), { id, root, dir: null, model: model ?? 'agy-default', agy: true, task, startedMs: Date.now() })
  say('noting how the files are now (up to a minute)…')
  const area = watched()
  const watch = startWatch({ ...area, roots: [...area.roots, resolve(root)] }) // the project too, when it sits in a folder left out
  const prompt = `${task}\n\nRules: work directly in this folder, the real project. You may run commands and tests, and read or change files elsewhere when the task needs it. Don't commit or push unless the task says so, and stop every server you start. When done, reply with a short summary: what you changed, inside and outside this folder, what you checked, and anything left undone.`
  say(`running Antigravity in ${root}…`)
  const started = Date.now()
  let run
  try {
    run = runAgy({ dir: root, prompt, mode: 'accept-edits', model, timeoutS: AGY_CODE_S, dataDir: DATA, full: true, closed: watch.envFiles, locked: true })
  } catch (err) {
    run = { status: 1, answer: '', denied: [], error: err.message, servedBy: `agy:${model ?? AGY_MODEL}` }
  }

  // Each part on its own, so one that fails can't hide the others. A part that failed is "unknown", never "none".
  const problems = []
  const part = (what, get) => {
    try {
      return get()
    } catch (err) {
      problems.push(`${what}: ${err.message.slice(0, 300)}`)
      return null
    }
  }
  const list = part('files changed on the PC', watch.changes)
  const guessed = !run.conversationId
  const own = part('its own record', () => actions(run.conversationId ?? conversationsSince(BRAIN, started), BRAIN)) ?? { commands: [], wrote: [], other: [], records: [] }
  const inside = part('the project diff', () => {
    const after = savePoint(root, `${id}-after`, before)
    return { ...between(root, before, after), skipped: [...new Set([...before.skipped, ...after.skipped])] }
  })
  const { ignored, repo, outside } = split(list ?? [], root, inside?.names ?? [])
  const diffFile = join(RUNS, `${id}.diff`)
  const fullList = join(RUNS, `${id}.changes.txt`)
  if (inside) writeFileSync(diffFile, inside.diff)
  writeFileSync(fullList, [...(list ?? ['(unknown)']).map(c => (c.path ? `${c.kind} ${c.path}` : c)), '', 'Commands:', ...(own.records.length ? own.commands : ['(unknown)']), ''].join('\n'))
  const show = (title, known, lines, max = 40) => console.log(`\n## ${title}\n${!known ? '(unknown)' : lines.length ? lines.slice(0, max).map(l => `- ${l}`).join('\n') : '(none)'}${lines.length > max ? `\n- …and ${lines.length - max} more, in ${fullList}` : ''}`)
  console.log(`## Antigravity summary (${run.error ? 'did not finish cleanly' : 'finished'})\n${run.answer || '(no answer)'}`)
  if (run.error) console.log(`\n## Error\n${run.error}`)
  if (problems.length) show('This report is incomplete', true, problems)
  console.log(`\n## Changed in the project\n${inside ? inside.stat || '(none)' : '(unknown)'}${inside?.commits ? `\n\nCommits: ${inside.commits}` : ''}`)
  if (inside?.skipped.length) show('Git could not read these, so they are not in the diff or the undo', true, inside.skipped)
  show(inside ? 'Changed in the project, but ignored by git (no undo)' : 'Changed in the project (no diff, so no undo)', list, summarise(ignored, own.wrote))
  show('Changed in its .git folder: branches, stashes, hooks, settings (no undo)', list, repo.map(c => `${c.kind === 'A' ? 'new' : c.kind === 'D' ? 'deleted' : 'changed'}: ${c.path.replace(/\\/g, '/').slice(resolve(root).length + 1)}`))
  show('Changed elsewhere on the PC (no undo; other programs running at the time show up too)', list, summarise(outside, own.wrote))
  show(`Commands it ran${guessed && own.records.length ? ' (it was cut off, so these come from every conversation begun since it started)' : ''}`, own.records.length, own.commands.map(c => c.replace(/\s+/g, ' ').slice(0, 300)))
  if (own.other.length) show('Other tools it used', true, own.other)
  if (run.denied.length) show('Refused', true, run.denied.map(d => (typeof d === 'string' ? d : JSON.stringify(d))))
  console.log(`\nNot covered: ${NOT_COVERED}.`)
  if (inside) console.log(`\nDiff: ${diffFile}${inside.diff.length ? `\nUndo its changes in the project: ${undoCommand(root, diffFile)}` : ''}`)
  console.log(`Forget the save points: helper code --clean ${id}`)
  log({ cmd: 'code', agy: true, model: run.servedBy, id, root, exit: run.error ? 1 : 0, diffChars: inside?.diff.length ?? 0, commands: own.commands.length, outside: outside.length, task: task.slice(0, 80) })
  if (run.error || problems.length) process.exitCode = 1
}

const code = async argv => {
  const { flags, rest } = parse(argv, ['model', 'clean'])
  if (flags.list) {
    for (const f of existsSync(RUNS) ? readdirSync(RUNS).filter(f => f.endsWith('.json')) : []) {
      const m = readJson(join(RUNS, f), {})
      if (m.cleanedMs) continue
      if (Date.now() - m.startedMs > WEEK_MS) {
        cleanRun(m)
        writeJson(join(RUNS, f), { ...m, cleanedMs: Date.now() })
        continue
      }
      console.log(`${m.id}  ${m.model}  ${m.root}  ${m.task?.slice(0, 60)}`)
    }
    return
  }
  if (flags.clean) {
    const metaFile = join(RUNS, `${flags.clean}.json`)
    const meta = readJson(metaFile, null)
    if (!meta) fail(`no run ${flags.clean}`)
    cleanRun(meta)
    writeJson(metaFile, { ...meta, cleanedMs: Date.now() })
    say(`removed ${meta.dir ?? `the save points of ${meta.id}`}`)
    return
  }
  const task = promptFrom(rest)
  if (!task.trim()) fail('usage: helper code [--model m] [--gh|--grok|--codex|--agy] "task"')
  if (task.length > 20_000) fail('task is over 20,000 chars; put the details in a file in the repo and point to it')
  const root = git(['rev-parse', '--show-toplevel'], process.cwd())
  // Trusted helpers only have secrets blocked; the free hub models get the full list.
  const tier = pickVendor(flags, ['codex', 'gh', 'grok', 'agy']) ? 'trusted' : 'untrusted'
  guard({ paths: [root], texts: [['task', task]], tier })
  if (flags.agy) return codeAgy({ root, task, model: flags.model })

  // A plain copy of HEAD with a fresh git repo: no history, remotes or .git/config for the helper to read.
  const id = `c-${stamp()}-${randomBytes(2).toString('hex')}`
  const dir = join(RUNS, id)
  mkdirSync(dir, { recursive: true })
  let run
  let diff
  try {
    const tar = join(tmpdir(), `${id}.tar`)
    git(['archive', '-o', tar, 'HEAD'], root)
    // Windows' own tar: Git Bash's GNU tar reads "C:" as a remote host.
    const tarExe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    execFileSync(existsSync(tarExe) ? tarExe : 'tar', ['-xf', tar, '-C', dir])
    rmSync(tar, { force: true })

    const files = walk(dir)
    const texts = []
    const tooBig = []
    for (const f of files) {
      const full = join(dir, f)
      if (statSync(full).size > SCAN_LIMIT) {
        tooBig.push(f)
        continue
      }
      const t = readFileSync(full, 'utf8')
      if (!t.slice(0, 8000).includes('\0')) texts.push([f, t])
    }
    if (tooBig.length) throw new Error(`files too big to scan: ${tooBig.slice(0, 5).join(', ')}`)
    guard({ paths: files.map(f => join(root, f)), texts, tier })

    const quiet = { cwd: dir, stdio: 'ignore' }
    execFileSync('git', ['init', '-q'], quiet)
    execFileSync('git', ['add', '-A'], quiet)
    execFileSync('git', ['-c', 'user.name=helper', '-c', 'user.email=helper@localhost', 'commit', '-q', '--no-verify', '-m', 'base'], quiet)

    const env = cleanEnv({ COPILOT_AUTO_UPDATE: 'false' }, k => flags.gh && /^(GH_|GITHUB_|COPILOT_GITHUB_)/.test(k))
    if (flags.codex) {
      run = runCodex({ id, root, dir, env, task, model: flags.model })
    } else if (flags.grok) {
      run = runGrok({ id, root, dir, env, task, model: flags.model, quiet })
    } else {
    let model = flags.model ?? (flags.gh ? 'auto' : cfg.codeModel)
    if (!flags.gh) {
      model = modelFor(model)
      Object.assign(env, {
        COPILOT_PROVIDER_BASE_URL: await ensureHub(),
        COPILOT_PROVIDER_API_KEY: hubKey(),
        COPILOT_MODEL: model,
        COPILOT_PROVIDER_MAX_PROMPT_TOKENS: String(cfg.maxPromptTokens),
        COPILOT_PROVIDER_MAX_OUTPUT_TOKENS: String(cfg.maxOutputTokens),
      })
    }
    let prompt
    let args
    if (flags.gh) {
      // TRUSTED (GitHub-hosted models): shell, web, memory, skills (~/.agents/skills) and the context7 + Playwright MCPs.
      // The GitHub and Chrome DevTools MCPs stay off: they reach the user's GitHub account and a real browser.
      // Copilot's own sandbox isn't used (on Windows its default policy still lets commands write the whole profile),
      // so the run spends credits only when the user approves it, as before.
      prompt = `${task}\n\nRules: make your changes in this folder (it is a throwaway copy; your diff is reviewed and applied by another agent). You may use the web, your skills and MCP tools, and run commands such as tests, but do not change files outside this folder. Do not commit. When done, reply with a short summary of what you changed, what you checked, and anything left undone.`
      // Only context7 is kept from the user's config; Playwright is added fresh with --isolated (no saved logins or cookies).
      const keep = new Set(['io.github.upstash/context7', 'context7'])
      const isolatedPlaywright = JSON.stringify({ mcpServers: { 'helper-playwright': { type: 'local', command: 'npx', args: ['@playwright/mcp@latest', '--isolated'], tools: ['*'] } } })
      args = ['-p', prompt, '--silent', '--allow-all-tools', '--allow-all-urls', '--enable-memory', '--no-ask-user',
        '--disable-builtin-mcps', ...copilotMcpNames().filter(n => !keep.has(n)).flatMap(n => ['--disable-mcp-server', n]),
        '--additional-mcp-config', isolatedPlaywright,
        '--no-auto-update', '--disable-client-telemetry', '--model', model]
    } else {
      // UNTRUSTED (free hub models). No shell and no web: Copilot's file tools are limited to this folder, so it cannot read the rest of the disk.
      prompt = `${task}\n\nRules: you can only read and edit files in this folder; there is no shell. Do not try to run tests or commands. When done, reply with a short summary of what you changed and anything left undone.`
      args = ['-p', prompt, '--silent', '--allow-all-tools', '--deny-tool', 'shell', '--deny-tool', 'url',
        '--disallow-temp-dir', '--disable-builtin-mcps', ...copilotMcpNames().flatMap(n => ['--disable-mcp-server', n]),
        '--no-auto-update', '--disable-client-telemetry', '--secret-env-vars', 'COPILOT_PROVIDER_API_KEY', '--no-custom-instructions']
      // Sealed, empty HOME and COPILOT_HOME (BYOK needs no GitHub login): otherwise Copilot loads ~/.agents/skills,
      // ~/.copilot/instructions, plugins and hooks into the free model's context.
      const isoHome = join(process.env.LOCALAPPDATA || tmpdir(), 'copilot-iso-home')
      mkdirSync(join(isoHome, '.copilot'), { recursive: true })
      Object.assign(env, { HOME: isoHome, USERPROFILE: isoHome, COPILOT_HOME: join(isoHome, '.copilot') })
    }
    if (process.env.HELPER_DRY_RUN) {
      console.log(JSON.stringify({ tier, args: args.map(a => (a === prompt ? '<prompt>' : a)) }, null, 1))
      throw new Error('dry run: Copilot was not started')
    }
    writeJson(join(RUNS, `${id}.json`), { id, root, dir, model, gh: !!flags.gh, task, startedMs: Date.now() })
    if (git(['status', '--porcelain'], root)) say('note: your uncommitted changes are not in the helper copy (it starts from HEAD)')
    live('copilot', 'code')
    say(`running Copilot CLI (${flags.gh ? `GitHub ${model}` : model}) in ${dir}…`)
    run = spawnSync('copilot', args, { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 })
    run.model = model
    }
    execFileSync('git', ['add', '-A'], quiet)
    diff = git(['diff', '--cached', '--binary'], dir)
  } catch (err) {
    removeRun(dir)
    throw err
  }
  const diffFile = join(RUNS, `${id}.diff`)
  writeFileSync(diffFile, diff ? `${diff}\n` : '')
  console.log(`## ${flags.codex ? 'Codex' : flags.grok ? 'Grok' : 'Copilot'} summary (exit ${run.status ?? run.signal ?? run.error?.message})\n${(run.stdout || '').trim()}`)
  if (run.status !== 0 && run.stderr) console.log(`\n## stderr\n${run.stderr.trim().slice(-3000)}`)
  console.log(`\n## Changes\n${git(['diff', '--cached', '--stat'], dir) || '(none)'}`)
  console.log(`\nDiff: ${diffFile}\nReview it, then apply in your tree with: git apply "${diffFile}"\nClean up with: helper code --clean ${id}`)
  log({ cmd: 'code', model: run.model, gh: !!flags.gh, grok: !!flags.grok, codex: !!flags.codex, id, root, exit: run.status, diffChars: diff.length, task: task.slice(0, 80) })
}

const handoff = async argv => {
  const { flags, rest } = parse(argv, ['file', 'check'])
  const dir = join(DATA, 'handoffs')
  if (flags.check) {
    const answer = join(dir, `${flags.check}.answer.md`)
    if (!existsSync(answer)) fail(`no answer yet at ${answer}`)
    process.stdout.write(readFileSync(answer, 'utf8'))
    return
  }
  const task = promptFrom(rest)
  if (!task.trim()) fail('usage: helper handoff [--file f]... [--inline] [--copy] "task"')
  guard({ paths: [process.cwd(), ...flags.file], tier: 'trusted' }) // Antigravity = Google, trusted
  // Always scan the files: Antigravity reads them even when they are only listed.
  const files = readFiles(flags.file)
  guard({ texts: [['task', task], ...files], tier: 'trusted' })
  const id = `h-${stamp()}-${randomBytes(2).toString('hex')}`
  const file = join(dir, `${id}.md`)
  const answer = join(dir, `${id}.answer.md`).replace(/\\/g, '/')
  const fileList = flags.file.length
    ? `\n\nFiles to read:\n${flags.file.map(f => `- ${resolve(f).replace(/\\/g, '/')}`).join('\n')}`
    : ''
  const inline = flags.inline ? files.map(([f, t]) => `\n\nFile: ${resolve(f)}\n\`\`\`\n${t}\n\`\`\``).join('') : ''
  const prompt = `${task}${fileList}${inline}\n\nWhen you finish, write your full answer as Markdown to ${answer}. If you make images, save them next to it as ${id}-1.png, ${id}-2.png and so on, and list them in the answer. If you cannot write there, print the answer instead.`
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, `<!-- For you, not part of the prompt:
1. Open Antigravity in ${process.cwd().replace(/\\/g, '/')}
2. Pick the best model in its list (newest Gemini, or a Claude model for hard reasoning while the free plan has one).
3. Paste everything below the line${flags.copy ? ' (it is already on your clipboard)' : ''}.
4. Tell Claude when the answer file exists. -->
---
${prompt}
`)
  if (flags.copy) {
    // Through a UTF-8 file: piping into PowerShell garbles non-ASCII text.
    const tmp = join(tmpdir(), `${id}.txt`)
    writeFileSync(tmp, prompt)
    spawnSync('powershell', ['-NoProfile', '-Command', `Get-Content -Raw -Encoding UTF8 '${tmp}' | Set-Clipboard`])
    rmSync(tmp, { force: true })
  }
  console.log(`Handoff ${id}\nPrompt: ${file}\nAnswer expected at: ${answer}\nRead it later with: helper handoff --check ${id}`)
  log({ cmd: 'handoff', id, files: flags.file.map(f => resolve(f)), task: task.slice(0, 80) })
}

// What each trusted helper offers. Listing models is free; a helper that can't answer is left out.
const trustedModels = () => {
  const list = (cmd, env) => spawnSync(cmd, ['models'], { encoding: 'utf8', windowsHide: true, timeout: 60000, env: cleanEnv(env), stdio: ['ignore', 'pipe', 'pipe'] }).stdout ?? ''
  const codexHome = process.env.CODEX_HOME || join(HOME, '.codex')
  return { agy: agyIds(list('agy')), grok: grokIds(list(grokExe(), grokEnv())), codex: codexIds(readJson(join(codexHome, 'models_cache.json'), null)) }
}
const modelsInUse = () => {
  const codexToml = join(process.env.CODEX_HOME || join(HOME, '.codex'), 'config.toml')
  const codex = existsSync(codexToml) ? readFileSync(codexToml, 'utf8').split(/^\s*\[/m)[0].match(/^model\s*=\s*"([^"]+)"/m)?.[1] : undefined
  return {
    hub: [...new Set(Object.entries(cfg.aliases).filter(([name, id]) => name !== 'embed' && !id.startsWith('auto')).map(([, id]) => id))],
    agy: [AGY_MODEL, AGY_PICTURE_MODEL],
    codex: codex ? [codex] : [],
  }
}

const ROW = 'Update the Helper Models'
const checkModels = async flags => {
  const quiet = msg => flags.quiet || say(msg)
  const state = readJson(STATE, {})
  if (!flags.force && !flags.all && Date.now() - (state.lastModelCheckMs ?? 0) < WEEK_MS) return quiet('checked less than a week ago')
  const base = flags.all ? await ensureHub().catch(() => null) : await findHub()
  if (!base && !flags.all) return quiet('hub not running; will try next session')
  // Only models the user's keys can serve; the hub also lists its whole catalog.
  // With --all a hub that fails is only left out, so the other helpers are still compared.
  const hub = base
    ? await hubFetch(base, '/models', { signal: AbortSignal.timeout(20000) }).then(r => r.json.data.filter(m => m.available !== false).map(m => m.id), err => {
      if (!flags.all) throw err
    })
    : undefined
  const now = TESTING && process.env.HELPER_MODELS ? JSON.parse(process.env.HELPER_MODELS) : { hub, ...(flags.all ? trustedModels() : {}) }
  const { ids, savedMs, ...before } = readJson(SNAPSHOT, {})
  if (ids) before.hub ??= ids // the file from before 2026-12-19
  // One that is gone is named once, so a row the user drops doesn't come back with every scan.
  const inUse = modelsInUse()
  const told = state.toldGone ?? []
  const changes = modelChanges(now, before, Object.fromEntries(Object.entries(inUse).map(([source, list]) => [source, list.filter(id => !told.includes(`${source}:${id}`))])))
  let note = changes.length ? 'helper models changed' : ''
  if (changes.length) {
    const waiting = JSON.parse(execFileSync(process.execPath, [INBOX, 'show'], { encoding: 'utf8' })).some(i => i.title.startsWith(ROW))
    const names = changes.flatMap(c => c.split(': ').at(-1).split(', '))
    if (waiting) note = 'helper model changes still waiting'
    else {
      execFileSync(process.execPath, [INBOX, 'add', JSON.stringify([{
        kind: 'skill-tweak',
        // Named after the models, so a later row isn't taken for a repeat of one that was turned down.
        title: `${ROW}: ${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ''}`.slice(0, 120),
        detail: `Follow "New models" in the free-helpers skill. ${changes.join('. ')}`.slice(0, 300), // the inbox's limit; state.json has it all
        target: '~/.claude/skills/free-helpers/MODELS.md',
      }]), HOME], { stdio: 'pipe' })
    }
  }
  // Saved only after the inbox has the row, so a failed add is tried again. While an older row still waits,
  // nothing is saved either, so what is new since then gets its own row later.
  // Ids are only ever added, so a list that comes back short once doesn't make its models look new later.
  const isWaiting = note.endsWith('waiting')
  if (!isWaiting) writeJson(SNAPSHOT, { savedMs: Date.now(), ...before, ...Object.fromEntries(Object.entries(now).filter(([, list]) => list?.length).map(([source, list]) => [source, [...new Set([...(before[source] ?? []), ...list])]])) })
  const toldGone = Object.entries(inUse).flatMap(([source, list]) => list.filter(id => (now[source]?.length ? !now[source].includes(id) : told.includes(`${source}:${id}`))).map(id => `${source}:${id}`))
  writeJson(STATE, { ...state, lastModelCheckMs: Date.now(), ...(isWaiting ? {} : { toldGone, ...(changes.length ? { changes } : {}) }) })
  const unread = flags.all ? Object.keys(NAMES).filter(source => before[source] && !now[source]?.length) : []
  if (unread.length) note = [note, `couldn't read the models of ${unread.map(source => NAMES[source]).join(', ')}`].filter(Boolean).join('; ')
  if (flags.all) console.log(note) // one line for the Toolbox; empty when there is nothing to say
  changes.forEach(c => quiet(c))
  if (!changes.length) quiet('no changes')
}

const testModels = async wanted => {
  const base = await ensureHub()
  const ready = (await hubFetch(base, '/models')).json.data.filter(m => m.execution_status === 'ready').map(m => m.id)
  for (const model of wanted.length ? wanted : ready) {
    const results = []
    for (const [name, { ask, ok }] of Object.entries(TESTS)) {
      const started = Date.now()
      let result
      try {
        const { json } = await hubFetch(base, '/chat/completions', { method: 'POST', signal: AbortSignal.timeout(200000), body: JSON.stringify({ model, max_tokens: 6000, messages: [{ role: 'user', content: ask }] }) })
        result = ok(json.choices?.[0]?.message?.content ?? '') ? 'right' : 'WRONG'
      } catch (err) {
        result = `no answer (${err.message.match(/→ (\d+)/)?.[1] ?? err.name})`
      }
      results.push(`${name} ${result} ${Math.round((Date.now() - started) / 1000)}s`)
    }
    console.log(`${model}: ${results.join(' · ')}`)
  }
}

const models = async argv => {
  const { flags, rest } = parse(argv, [])
  if (flags.test) return testModels(rest)
  if (flags.check) {
    try {
      await checkModels(flags)
    } catch (err) {
      // Quiet is for the session start; the Toolbox has to hear about a failure.
      if (!flags.quiet || flags.all) throw err
    }
    return
  }
  const base = await ensureHub()
  const { json } = await hubFetch(base, '/models')
  console.log(`Aliases: ${Object.entries(cfg.aliases).map(([k, v]) => `${k}=${v}`).join(', ')}\n`)
  console.log(json.data.map(m => m.id).sort().join('\n'))
}

const setkey = async argv => {
  const key = (argv[0] ?? execFileSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard'], { encoding: 'utf8' })).trim()
  if (!/^freellmapi-\S+$/.test(key)) fail('that does not look like a FreeLLMAPI key (freellmapi-…). Copy it from the tray icon first.')
  writeJson(CONFIG, { ...userCfg, hubKey: key })
  say(`saved to ${CONFIG}`)
}

const status = async () => {
  const base = await findHub()
  const week = readLog().filter(e => Date.now() - Date.parse(e.ts) < WEEK_MS)
  console.log(`Hub: ${base ?? 'not running'}${existsSync(cfg.hubApp) ? '' : ' (app not installed)'}`)
  console.log(`Key: ${anyKey() ? 'set' : 'missing (helper setkey)'}`)
  console.log(`Guard: ${TIERS.untrusted ? 'on (trusted and untrusted tiers)' : `MISSING ${BLOCKLIST}`}`)
  console.log(`Aliases: ${Object.entries(cfg.aliases).map(([k, v]) => `${k}=${v}`).join(', ')}`)
  console.log(`Calls this week: ${week.length} (${['ask', 'image', 'code', 'handoff'].map(c => `${c} ${week.filter(e => e.cmd === c).length}`).join(', ')})`)
  console.log(allowances(readLog()).join('\n'))
}

const guardCmd = async argv => {
  const texts = argv.includes('-') ? [['stdin', readFileSync(0, 'utf8')]] : []
  const tier = argv.includes('--trusted') ? 'trusted' : 'untrusted'
  const paths = argv.filter(a => a !== '-' && a !== '--trusted')
  const fileTexts = paths.filter(p => existsSync(p) && statSync(p).isFile()).map(p => [p, readFileSync(p, 'utf8')])
  guard({ paths, texts: [...texts, ...fileTexts], tier })
  console.log(`OK: nothing blocked (${tier} tier)`)
}

const COMMANDS = { ask, image, code, handoff, models, setkey, status, guard: guardCmd }
const [cmd, ...argv] = process.argv.slice(2)
if (!COMMANDS[cmd]) fail('usage: helper ask|image|code|handoff|models|guard|setkey|status … (see the top of helper.mjs)')
COMMANDS[cmd](argv).catch(err => fail(err.message))
