---
name: free-helpers
description: Hand jobs to other AI models that cost no Claude usage. Trusted helpers - Antigravity (Gemini, and Nano Banana pictures), ChatGPT through Codex, and Grok; free hub models (Groq, NVIDIA, OpenRouter, AI Studio) for bulk text. Use for AI-made pictures and concept images, outside ideas or a review of a big plan, small from-scratch builds, bulky jobs that would need many subagents, when Claude usage is near its cap, when the user says "ask Gemini", "ask ChatGPT", "ask Grok", "make an image" or "use the free helpers", or for Antigravity, Codex, Grok, Copilot, FreeLLMAPI or Ollama setup questions.
---

# Free helpers

Claude stays the planner and the reviewer. The user wants these allowances used, not saved, and does not want to be asked before each run. Use them where they help; never force it.

Whenever a helper was used, the reply says so in one line: which one, and what it did or found.

## Who does what
| Job | Helper | Command |
|---|---|---|
| Pictures, concept images, textures | Antigravity (Nano Banana) | `helper image --out <folder> [--name n] [--count 1-4] [--ref picture]... "prompt"` |
| Outside ideas for a big plan | Antigravity first (the smartest of them), then Grok; ChatGPT for first-draft ideas | `helper ask --agy "…"`, `helper ask --grok "…"`, `helper ask --codex "…"` |
| Review of a big plan | fresh Claude first, then Antigravity; Grok or ChatGPT when it is low | `helper ask --agy --file PLAN.md "…"` |
| From-scratch page, SVG art or prototype | Antigravity: it works in the real project and can run and test what it makes. For a job that needs its window or the user's eye, write the brief for them to paste | `helper code --agy "…"`, `helper handoff --copy "…"` |
| Simple standalone script or tool, rewording, sorting, easy lookups, also with private text | ChatGPT, treated like Haiku | `helper code --codex "…"`, `helper ask --codex "…"` |
| Bulk text (summarise, classify, convert) | free hub models | several `helper ask --model fast … --out part-N.md` in parallel, then merge |

- **Code reviews are Claude's job,** risky ones included (the rule is in the global `CLAUDE.md`). No helper does them.
- **Give them jobs that start from an empty folder or a short brief.** Changing a project Claude built means reading all its code first, which eats their allowance.
- **ChatGPT's free model is about as clever as Haiku:** first-draft ideas and plan reviews are fine, but weigh them as Haiku's, and never rest a decision on facts it gives. These roles fit today's models (table in `MODELS.md`); the user says when a better one arrives.
- **At most two outside helpers per job.**
- **Pick by what is left:** `helper status` shows the Antigravity and ChatGPT allowances and counts Grok's runs. Lean on one that resets soon with plenty left. When Antigravity is low, keep the rest for planning, because pictures can be made on the Gemini website instead.
- **Use it before it resets:** when an allowance resets within about two days with plenty left, suggest one useful job for it, from the user's open plans or ideas. Never invent work: briefing and checking a helper costs Claude usage too.
- **If one fails or answers empty** (exit 1), use the next. Don't retry the same one more than once.
- **Outside ideas:** give the goal and the fixed decisions, never Claude's own take, or they just agree with it. Show only what is new or better, and name the source.
- **Weigh every answer.** Helpers make things up and miss details; check facts and code before using them.
- Prompts must stand alone, with the files attached: helpers don't see this conversation.

## Trust tiers (the user's decisions, 2026-12-01 and 2026-12-18)
The user trusts OpenAI, Google, xAI and GitHub-hosted models like Claude, and does not trust the free hub models. Look at Grok again once there is an employer's code to protect.

| | Trusted: `--agy`, `--codex`, `--grok`, `--gh`, `image`, `handoff` | Untrusted: `ask` and `code` on hub models |
|---|---|---|
| Guard blocks | secrets only: keys, passwords, `.env`, credential folders, the user's email, `.no-free-helpers` folders | everything: secrets, plus course work and personal files |
| `ask` runs in | an empty folder, with no commands | the hub, text only |
| `code` runs in | Antigravity: the real project. The others: a throwaway copy | a throwaway copy |
| `code` tools | Codex and `--gh`: web, commands, skills, context7 + Playwright. Antigravity: commands, web and files anywhere on the PC. Grok: file tools only, because its sandbox doesn't work on Windows | file tools only; sealed empty HOME |
| `code` edits | Antigravity: anywhere, reported afterwards. The others: only inside the throwaway copy (Codex enforces it, Grok has no shell to leave it with, `--gh` is only asked to) | only inside the throwaway copy |

- **Why the copy, even for trusted helpers:** they are weaker than Opus, so Claude reviews every diff before it reaches the real folder. Antigravity is the exception (the user, 2026-12-26): "it is smart enough to do what it is told to do"; they only want Claude to know afterwards what it did.
- **Why secrets are still blocked for trusted helpers:** a leaked key can't be taken back.
- **What the block can't stop:** Antigravity's file tool can't open keys and `.env` files, but a command it runs could. Look for that in the report's list of commands.
- **Never for any helper:** the GitHub MCP, Chrome DevTools or Claude in Chrome, because they act as the user on real accounts. Playwright always runs `--isolated`, with no saved logins.

If the guard blocks a call, don't strip the content out to sneak it through. Use a trusted helper or do the job with Claude.
The list is `~/.claude/helpers/blocklist.txt`: entries after `[untrusted-only]` apply to untrusted helpers only.

## More commands (`helper` is on PATH in Bash and PowerShell)
| Job | Command |
|---|---|
| Question | `helper ask [--agy\|--codex\|--grok] [--model <id>] [--file f]... [--out f] "prompt"` (`-` = stdin). Without a helper flag it goes to the hub: `--model smart\|fast\|gemini\|<id>` |
| Coding with Antigravity | `helper code --agy "task"` in a git repo. See "Antigravity coding jobs" below |
| Coding with the others | `helper code [--codex\|--grok\|--gh] "task"` in a git repo. The helper edits a copy of HEAD with no git history, and you get a diff file. **Review the diff yourself**, `git apply <diff>`, run the tests yourself, then `helper code --clean <id>` |
| GitHub's own models | `helper code --gh` spends Copilot credits, so ask first. Normally skip it |
| By hand | `helper handoff [--file f]... [--copy] "task"` writes a prompt for the user to paste into Antigravity. Only for jobs that need its window or the user's eye |
| Models, allowances | `helper models`, `helper status` |
| Privacy dry run | `helper guard [--trusted] <path>…` or `… \| helper guard [--trusted] -` |

## Antigravity coding jobs
It works in the real project with full access, and `helper` reports what it did.
1. **Start** it with `run_in_background`: even a small job takes 5 to 10 minutes, and it may take 25. Wait for the notice, and don't touch that project meanwhile, or your own edits land in its report and its undo.
2. **Read the whole report:** the project diff, ignored files, changes elsewhere on the PC, the commands, and what was refused. Look at anything you didn't ask for, and at a command that started a server, pushed or opened a key file. Files other programs wrote at the same time are listed too.
3. **Check the work** as you would any diff, and tell the user in a line or two what it changed, naming everything outside the project.
4. **Undo**, if needed, with the undo line it prints, exactly as printed. That covers the project only: ignored files, its `.git` folder and files elsewhere have no undo. In a project whose `.gitattributes` sets line endings, a restored file may come back with those. Uncommitted work from before the run is kept either way. Then `helper code --clean <id>`.

Its last lines name what it can't see, such as installed programs, apps' own data (AppData) and anything that isn't a file. "(unknown)" means that part failed, never that nothing changed.

## Antigravity rules
Google's terms (read 2026-12-18) allow calling the unmodified `agy` program from another tool. These keep the account safe:
- **Only through `helper`,** which refuses every MCP and browser tool for that run (the servers still start) and leaves the user's own Antigravity alone. Question and picture runs also get no commands and can't write outside their folder.
- **Never in a loop or on a schedule,** and always wait for the result. The helper refuses a second run at the same time and more than 20 a day.
- **Never touch its sign-in tokens** or route other tools through it, and never paste its logs: they hold the account email.
- **Read `denied actions`** when the helper prints it: a refused step still reports success.
- A question or code run costs about 2% of the weekly allowance, a picture about 3 to 4%. Both take about a minute. Ask for several pictures in one run with `--count`.
- **Picture limits:** `helper image` follows the owner's rules in `~/.claude/helpers/picture-rules.mjs`: it refuses a prompt that breaks them and adds them to every other one. When it refuses, reword the prompt; never edit the rules or go around them. Look at each picture before using it and drop one that breaks them. The same limits hold for anything else a helper draws (SVG, icons) and for prompts pasted by hand: `helper image --print "prompt"` checks one and prints it with the rules.
- **Pictures when the allowance is low (under about 10%) or used up:** don't wait for the reset and don't drop the pictures. Give the user paste-ready prompts (from `--print`), one per picture with its file name, for the Gemini website: it has its own, more generous limit, and the user is happy to run them there. Carry on with placeholders meanwhile.

## Hub models

Aliases live in `~/.claude/helpers/config.json` under `aliases`; the current models and their speeds are in `MODELS.md`.
- `fast` = Qwen on Groq, for bulk work.
- `smart` = Nemotron 3.5 Super, the default: accurate, but only about 50 requests a day.
- `ultra` = GLM 5.3 Flash: the best answers here, but about 2 minutes each.
- `code` = the same model as `smart`.
- `gemini` = `gemini-flash`, which tracks Google's latest Flash. It is slow (about 1 min) and has about 20 requests a day.

A pinned model that is busy falls back to `auto` (the reply's `answered by` line says so); add `--strict` to stop that.
- A prompt that starts with `--` goes after a lone `--`.

## Rules
- **No Gemini CLI:** Google ended its free "Login with Google" tier on 2026-06-18 (moved to Antigravity), and its terms ban using that login from third-party tools. Use `agy` through `helper`.
- **Paid OpenRouter:** never store a paid key. When a paid model is clearly worth it, ask first with a cost estimate.
- **Ollama** is off on this laptop; only the small `nomic-embed-text` embedding model is OK. Turn on bigger local models once the hardware allows.
- **New models:** the Toolbox's Scan now (`helper models --check --all`) compares what all the helpers offer, and a weekly check at session start does it for the hub alone. Changes become one `Update the Helper Models` row in the Upgrades inbox. See "New models" below.
- **The hub runs itself:** the FreeLLMAPI hub at 127.0.0.1:31415 starts itself through `helper` and stays in the tray. Providers in use: AI Studio, Groq, NVIDIA, OpenRouter (Cerebras and Mistral skipped, they need payment). Do not ask the user to open the app or re-add providers. Read model names from `helper models`; they change.

## New models (applying an `Update the Helper Models` row, or when the user says a helper got a better one)
1. Read the row, the full list of changes (`changes` in `~/.claude/helpers/state.json`) and today's setup in `MODELS.md`. Look up what each new model is good at and what it costs of the allowance: the maker's page and one independent source.
2. Test. Hub: `helper models --test [id]...` (four questions with known answers; some models take minutes, and Gemini allows about 20 requests a day). Antigravity, ChatGPT and Grok: one real question with `helper ask --agy|--codex|--grok --model <id>`, and only for a model that could replace the one in use.
3. Propose the best setup to the user: which model does which job, what changes and why. Change nothing that isn't better. Only the user can change which models a hub key may use (dashboard → Keys), so name the exact one to tick.
4. After their yes: set the model where the table in `MODELS.md` says, update that table, and change "Who does what" above if a helper earned a bigger or smaller job.

Setup and config commands for every tool are in `SETUP.md`. For Google-specific setup questions, also try `helper ask --model gemini`.
