---
name: free-helpers
description: Hand jobs to free models (Gemini, OpenRouter :free, Groq, Cerebras, NVIDIA, Mistral via the local FreeLLMAPI hub; Codex CLI (trusted, full tools) or Copilot CLI for coding in a throwaway copy; a paste-it-yourself Antigravity handoff). Use when a job is very bulky or needs many parallel subagents, when Claude usage is near its cap, when another model is clearly better at the task (e.g. SVG/animation, image generation), for a second opinion on a plan or diff, when the user says "ask Gemini", "use the free models/helpers", or for Antigravity/Copilot/Codex/FreeLLMAPI/Ollama setup questions.
---

# Free helpers

Claude stays the planner and the reviewer. Helpers are free and weaker, so use them only when it makes sense:
- **Bulk jobs:** many files to summarise, classify or convert, or something that would need lots of subagents.
- **Usage pressure:** Claude usage is near the cap, or a job big enough to wipe out a Pro window.
- **A better model for the task:** see `MODELS.md` (for example, Gemini for SVG and animation, Nano Banana for images through a handoff).
- **Second opinions:** on a plan or diff. Weigh the answer; don't just adopt it.
- **Otherwise:** do it yourself. The user pays for Claude and wants high-quality output.

Whenever a helper was used, the reply says so in one line: what went to which model (the helper prints `answered by …`).

## Trust tiers (the user's decision, 2026-12-01)
The user trusts OpenAI, Google and GitHub-hosted models like Claude, and does not trust xAI or the free hub models.

| | Trusted: `--codex`, `--gh`, `handoff` (Antigravity) | Untrusted: `ask` (hub), `code` (Copilot on hub models), `--grok` |
|---|---|---|
| Guard blocks | secrets only: keys, `.env`, credential folders, the user's email, `.no-free-helpers` folders | everything: secrets, plus course work and personal files (resume, about-me, notes, `~/OneDrive`, `~/Documents`) |
| Tools | web, commands, skills (`~/.agents/skills`), context7 + Playwright MCPs, memory | file tools in the copy only; sealed empty HOME (no skills, instructions or MCPs) |
| Edits | Codex: only inside the copy (its sandbox enforces it). `--gh`: asked to stay in the copy, not enforced | only inside the throwaway copy |
| Reads | the whole profile, by shell (and Playwright, through `file://`) | the copy only |

- **Why the copy, even for trusted helpers:** they are weaker than Opus, so Claude reviews every diff before it reaches the real folder.
- **Why secrets are still blocked for trusted helpers:** a leaked key can't be taken back.
- **Never for any helper:** the GitHub MCP, Chrome DevTools or Claude in Chrome, because they act as the user on real accounts. Playwright always runs `--isolated`, with no saved logins.

If the guard blocks a call, don't strip the content out to sneak it through. Use a trusted helper or do the job with Claude.
The list is `~/.claude/helpers/blocklist.txt`: entries after `[untrusted-only]` apply to untrusted helpers only.

## Commands (`helper` is on PATH in Bash and PowerShell)
| Job | Command |
|---|---|
| Question / text job | `helper ask [--model smart\|fast\|gemini\|<id>] [--file f]... [--out f] "prompt"` (`-` = stdin) |
| Bulk | run several `helper ask … --out part-N.md` calls in the background in parallel, then merge |
| Coding | `helper code [--model <id>] "task"` (in a git repo). It runs Copilot CLI on free models in a copy of HEAD with no git history, and Copilot gets only file tools for that folder (no shell, web or add-ons). It prints a diff file. **Review the diff yourself**, then `git apply <diff>` and run the tests yourself; finish with `helper code --clean <id>` |
| Grok (xAI, free tier) | `helper code --grok [--model <id>] "task"`. Same throwaway copy, diff review and `--clean`. The user doesn't trust xAI: it refuses to run unless the privacy pins in `~/.grok/config.toml` and `requirements.toml` are set (SETUP.md). Use only for code jobs that hold nothing sensitive |
| Codex (OpenAI, trusted) | `helper code --codex [--model <id>] "task"`. Same throwaway copy, diff review and `--clean`. The strongest helper: OpenAI's model with web, commands (tests), the user's skills, context7, Playwright and memory. The ChatGPT free tier has tight limits (reportedly about 30 min of work), so save it for real coding jobs |
| GitHub's own models (trusted) | `helper code --gh [--model <name>] "task"`. Same tools as Codex. It spends the user's student Copilot AI credits, so ask before each run. Its shell is not sandboxed; the prompt tells it to stay in the copy |
| Antigravity / images / huge jobs | `helper handoff [--file f]... [--inline] [--copy] "task"` → tell the user to paste it into Antigravity; later `helper handoff --check <id>`. Listed files are scanned too; `--inline` pastes their contents into the prompt |
| Models | `helper models` (lists the hub's models), `helper status` |
| Privacy dry run | `helper guard [--trusted] <path>…` or `… \| helper guard [--trusted] -` |

Aliases live in `~/.claude/helpers/config.json` under `aliases`; the current models and their speeds are in `MODELS.md`.
- `fast` = Qwen on Groq, for bulk work.
- `smart` = the hub's `auto:smart` route.
- `ultra` = Nemotron Ultra.
- `code` = Poolside on OpenRouter.
- `gemini` = `gemini-flash`, which tracks Google's latest Flash. It is slow (about 1 min) and has about 20 requests a day.

A pinned model that is busy falls back to `auto` (the reply's `answered by` line says so); add `--strict` to stop that.
- A prompt that starts with `--` goes after a lone `--`.
- Free models make things up and miss details. Check facts and code before using them.
- Give helpers small, self-contained prompts with the files attached. They don't see this conversation.

## Rules
- **Never call `agy` yourself** (not even `agy -p` or `agy models`). Google's FAQ says wrapping it in another agent can get the account suspended. Antigravity is used only through `helper handoff`, which the user runs.
- **No Gemini CLI:** Google ended its free "Login with Google" tier on 2026-06-18 (moved to Antigravity), and its terms ban using that login from third-party tools. Google stays paste-only.
- **Paid OpenRouter:** the user has a funded key, but it is never stored. When a paid model is clearly worth it, ask first with a cost estimate.
- **Ollama** is off on this laptop; only the small `nomic-embed-text` embedding model is OK. Turn on bigger local models once the user has the MacBook.
- **New models:** a weekly check (SessionStart hook, `helper models --check`) adds "Research new model …" items to the Upgrades inbox. When applying one:
  - research the model;
  - update `MODELS.md` and the aliases;
  - tell the user to check Antigravity's own list for a newer default.
- **The hub runs itself:** the FreeLLMAPI hub at 127.0.0.1:31415 starts itself through `helper` and stays in the tray. Providers in use: AI Studio, Groq, NVIDIA, OpenRouter (Cerebras and Mistral skipped, they need payment). Do not ask the user to open the app or re-add providers. Read model names from `helper models`; they change.

Setup and config commands for every tool are in `SETUP.md`. For Google-specific setup questions, also try `helper ask --model gemini`.
