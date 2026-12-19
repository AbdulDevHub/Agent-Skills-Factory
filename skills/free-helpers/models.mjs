// What changed in the models the helpers can use, and a small fixed test to compare hub models. No network here.

const NOT_CHAT = /image|embed|tts|audio|live|vision-only|guard|rerank|translate|robotics|^(auto|fusion|claude-)/i
const NAMES = { hub: 'Free hub', agy: 'Antigravity', codex: 'ChatGPT', grok: 'Grok' }

// now and before: { hub, agy, codex, grok }, each a list of model ids, or undefined when it could not be read.
// inUse: the same shape, the ids the setup points at. Returns one plain line per thing worth a look.
// A source with no list from before only sets its baseline; a source that can't be read says nothing.
export const modelChanges = (now, before, inUse) =>
  Object.keys(NAMES).flatMap(source => {
    const ids = now[source]
    if (!ids?.length) return []
    const fresh = before[source] ? ids.filter(id => !before[source].includes(id) && !NOT_CHAT.test(id)) : []
    const gone = (inUse[source] ?? []).filter(id => !ids.includes(id))
    return [
      ...(gone.length ? [`${NAMES[source]}: in use but gone: ${gone.join(', ')}`] : []),
      ...(fresh.length ? [`${NAMES[source]}: new: ${fresh.slice(0, 8).join(', ')}${fresh.length > 8 ? ` and ${fresh.length - 8} more` : ''}`] : []),
    ]
  })

// Ids from what `agy models` and `grok models` print.
export const agyIds = text => [...text.matchAll(/^([a-z][\w.-]+)\t/gm)].map(m => m[1])
export const grokIds = text => [...text.matchAll(/^\s+[*-] ([\w.-]+)/gm)].map(m => m[1])
export const codexIds = json => (json?.models ?? []).filter(m => m.visibility === 'list').map(m => m.slug)

// Four questions with a checkable answer. The same ones were used for the results in MODELS.md.
export const TESTS = {
  sum: {
    ask: 'Sam has $20, buys 9 pens at 3 for $4 and 2 notebooks at $2.50 each, then returns 1 notebook for a refund. How much money does Sam have? Work it out briefly, then give the number alone on the last line.',
    ok: a => /(^|\D)5\.50?\W*$/.test(a.trim()),
  },
  code: {
    ask: 'What does this JavaScript print? Think briefly, then give only the output on the last line.\nconst a=[3,1,10,2]; const b=a.sort(); b.push(a.length); console.log(a.join("-"), [..."abca"].filter((c,i,s)=>s.indexOf(c)===i).length)',
    ok: a => /(^|[^\d-])1-10-2-3-4 3(?!\d)/.test(a),
  },
  bugs: {
    ask: 'Find every bug that could lose data in this function. One short line per bug, no other text.\nasync function cleanup(dir){ // delete backups older than 30 days\n  for (const n of await readdir(join(ROOT, dir))) {\n    const s = await stat(join(ROOT, dir, n))\n    if (Date.now() - s.mtimeMs > 30*24*3600) await rm(join(ROOT, dir, n), {recursive:true, force:true})\n  }\n}\n// dir comes from the web request',
    ok: a => /milli|1000|\bms\b|43 min/i.test(a) && /travers|\.\.|escape|outside/i.test(a),
  },
  json: {
    ask: 'Sort each line into "bug", "idea" or "praise". Reply with only a JSON array of 5 strings, no code fence.\n1. The save button does nothing on Safari\n2. Could you add dark mode?\n3. Love the new icons!\n4. It would be nicer if search remembered my filters\n5. Export gives an empty file',
    ok: a => {
      try {
        return JSON.parse(a.trim()).join() === 'bug,idea,praise,idea,bug'
      } catch {
        return false
      }
    },
  },
}
