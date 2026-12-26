# Setup and config reference

## Contents
- FreeLLMAPI (the hub)
- Copilot CLI (the coding harness)
- Antigravity (agy), trusted tier
- Ollama
- Files
- Grok Build (xAI), trusted tier
- Codex CLI (OpenAI), trusted tier

## FreeLLMAPI (the hub)
- **Install:** the Windows installer from https://github.com/tashfeenahmed/freellmapi/releases/latest (`FreeLLMAPI-Setup-<ver>.exe`). It installs to `%LOCALAPPDATA%\Programs\freellmapi-desktop\FreeLLMAPI.exe`, runs from the tray, and needs no password.
- **Data:** `%APPDATA%\FreeLLMAPI\`, which holds `freeapi.db` (encrypted keys), `config.json` (the port) and `logs\freeapi.log`.
- **Address:** `helper` finds the port automatically: first the port in `config.json`, then 31415. It accepts only a real `/v1/models` answer that works with the key. You can pin it with `hubUrl` in `~/.claude/helpers/config.json`.
- **Provider keys:** the user adds them in the dashboard (tray → Open Dashboard → Keys). Keys never go through chat.
  - AI Studio: https://aistudio.google.com/apikey
  - OpenRouter: the free key only
  - Groq: https://console.groq.com/keys
  - Cerebras: https://cloud.cerebras.ai
  - NVIDIA: https://build.nvidia.com
  - Mistral: https://console.mistral.ai
- **Unified key:** tray → Copy Key, then `helper setkey`, which reads the key from the clipboard.
- **Routing:**
  - Set the fallback chain on the dashboard's Models page.
  - Per request, `model` can be `auto`, `auto:fast`, `auto:smart`, `auto:<profile>` or a model ID.
  - The `X-Routed-Via` header shows which model actually answered.
- **Terminal key management:** `npx freellmapi keys add|list|remove|test <platform>` (needs a dashboard token).
- **Ollama as a provider:** on the Keys page, choose Custom provider and point it at `http://localhost:11434/v1`. Leave it off on this laptop.

## Copilot CLI (the coding harness)
- **Version:** 1.0.105, installed through the VS Code shim. Update with `copilot update`.
- **Custom provider (BYOK), used by `helper code`:**
  - Set `COPILOT_PROVIDER_BASE_URL=<hub>/v1`, `COPILOT_PROVIDER_API_KEY=<unified key>` and `COPILOT_MODEL=<id>`.
  - Optionally set `COPILOT_PROVIDER_MAX_PROMPT_TOKENS` and `COPILOT_PROVIDER_MAX_OUTPUT_TOKENS`.
  - Full reference: `copilot help providers`.
- **How `helper code` runs it (free hub models, untrusted):** `copilot -p "<task>" --silent --allow-all-tools --deny-tool shell --deny-tool url --disallow-temp-dir --disable-builtin-mcps --disable-mcp-server <each> --no-custom-instructions`, with HOME, USERPROFILE and COPILOT_HOME set to an empty `%LOCALAPPDATA%\copilot-iso-home`. Otherwise Copilot loads `~/.agents/skills`, `~/.copilot/instructions`, plugins and hooks. BYOK works without a GitHub login there. Tested 2026-12-01: only Copilot's two built-in skills are visible.
- **`--gh` (GitHub-hosted models, trusted):** `--allow-all-tools --allow-all-urls --enable-memory --no-ask-user`, built-in MCPs off, and every server in `~/.copilot/mcp-config.json` disabled except context7. Playwright is added through `--additional-mcp-config` with `--isolated`. If `mcp-config.json` can't be parsed, the run stops rather than leaving unknown servers on. It has the real HOME, so it gets skills. It has no sandbox, because Copilot's Windows sandbox policy still allows writes across the profile; the prompt asks it to stay in the copy. GitHub env tokens are kept for its login, so it could act on GitHub through its shell. Preview the flags with `HELPER_DRY_RUN=1 helper code --gh "x"` (the dry run covers Copilot runs only; `--codex` and `--grok` run for real).
  - Denies always win over allows. With no shell, the file tools are limited to the working folder.
  - Why no `--sandbox`: Copilot's sandbox still lets shell commands read outside the project copy.
  - Permission rules: `copilot help permissions`. Sandboxing: `copilot help sandbox`.
- **GitHub's own models:** omit the provider settings and pass `--model <name>`. This spends Copilot credits; check with `/usage` or `/model` in an interactive `copilot` session.
- **Config:** `copilot config --list` and `copilot help config`.

## Antigravity (agy), trusted tier
- **Version:** 1.6.4, signed in by the user. `agy models`, `agy usage`, `agy changelog`.
- **Terms:** section 6 of Google's Antigravity terms (https://antigravity.google/terms/, read 2026-12-18) allows running the unmodified program headless and as a tool of another agent. Banned: using its sign-in outside it, changing it, or using it as a raw model proxy. The penalty is Antigravity access only. Re-read the terms if a run is ever refused.
- **How the helper runs it** (`vendors.mjs`): `agy -p "<prompt>" --mode plan|accept-edits --model <id> --output-format json --print-timeout <s> --settings <json>`. Questions and pictures run in an empty folder with `--sandbox`; a coding job runs in the real project without it.
  - `--settings` lasts for one run and never changes the user's own settings. It denies `mcp(*)`, `execute_url(*)` and secret files, and for questions and pictures also `command(*)` and writing outside the folder.
  - Only deny rules hold in a headless run. An allow list does not: on 2026-12-19 commands missing from it ran anyway and read a file outside the copy. So question and picture runs get no commands at all.
  - Its file tool can still read ordinary files outside the folder; the denied secret folders are refused. Writing outside the folder is refused by a generated list of everything beside it (`writeDenies`); brand-new files directly in a parent folder are the one thing that list can't name.
  - **Coding jobs have full access** (the user, 2026-12-26). `changes.mjs` reports what happened: `scan.ps1` lists the home folder and the drive's other non-Windows folders before and after (about 45 s the first time, then about 5 s), a hidden commit under `refs/helper/` holds the project as it was, and the commands come from `transcript.jsonl`. Tested 2026-12-26 on a real run: a project fix, an ignored file, a new file and a deletion outside the project were all listed, and `.env` was refused to its file tool. Watching the drive live was tried and dropped: it missed a burst of 3,000 files.
  - It can't stop the MCP servers from starting: they live in the global `~/.gemini/config/mcp_config.json`, and only `agy mcp disable` (global) does that. The user's own Antigravity is left alone, so a run starts a little slower.
  - Tested 2026-12-19: a Chrome DevTools call, `gh auth status` and a file outside the copy were all refused.
  - A refusal by a deny rule is missing from `denied_actions`; the helper reads it from the conversation's `transcript.jsonl`.
  - Long prompts go through a `PROMPT.md` file, because Windows limits the command line.
  - Pictures come from its image generator subagent, so a prompt must not forbid subagents. They are saved as JPG under `~/.gemini/antigravity-cli/brain/<conversation>/`, and the helper copies them out.
- **Privacy:** data use is off in its settings (the user, 2026-12-19).

## Ollama
- **Version:** 0.32.13. Models: gemma4:e4b, gemma4:e2b-it-qat, qwen2.5-coder:7b, nomic-embed-text.
- **On this laptop:** use embeddings only (`nomic-embed-text`). Start it with `ollama serve`; the API is `http://localhost:11434/v1`.
- **Once the hardware allows:**
  - Pull a strong coding model.
  - Add it to the FreeLLMAPI fallback chain (or point `COPILOT_PROVIDER_BASE_URL` at Ollama directly).
  - Remove the "Ollama off" note from `SKILL.md`.

## Files
- **Code:** `~/.claude/skills/free-helpers/helper.mjs` (commands, privacy guard, hub, Copilot), `vendors.mjs` (Antigravity, Codex and Grok questions, pictures, allowances), and `changes.mjs` with `scan.ps1` (what an Antigravity coding job changed; needs PowerShell 7). Tests: `node --test helper.test.mjs` in that folder; they run offline and cost nothing. The launchers are `~/.local/bin/helper` (bash) and `helper.cmd` (PowerShell/cmd).
- **Data:** `~/.claude/helpers/`:
  - `config.json` (key, aliases)
  - `blocklist.txt`
  - `log.jsonl`
  - `handoffs/`
  - `runs/` (code copies and diffs; `helper code --list` removes copies older than a week)
  - `models-snapshot.json` and `state.json`
- **Weekly model watch:** the SessionStart hook in `~/.claude/settings.json` runs `helper models --check --quiet`.

## Grok Build (xAI), trusted tier

Added 2026-11-27, trusted since 2026-12-18 (the user's decision). Secrets stay blocked. It runs through `helper ask --grok` and `helper code --grok`.
- **Questions:** `grok --prompt-file PROMPT.md --tools read_file` in an empty folder, no web. Took 11 s on 2026-12-19.
- Install: the user runs xAI's official PowerShell installer from `https://x.ai/cli/install.ps1` (auto mode blocks Claude from running it). It puts `grok.exe` and `agent.exe` in `~/.grok/bin`.
- Login: `grok login` (X or Grok account; free tier with unpublished limits).
- Privacy pins (keys from community traffic analysis of grok 0.2.93, not from xAI's docs):
  - `~/.grok/config.toml`: `[features] telemetry = false`, `web_fetch = false`; `[telemetry] trace_upload = false`; `[harness] disable_codebase_upload = true`; `[cli] auto_update = false`.
  - Not `requirements.toml`: xAI manages it, and `grok login` deleted the copy we pinned (2026-11-27).
  - The helper says so when one is missing, and always forces `GROK_TELEMETRY_ENABLED=false`, `GROK_TELEMETRY_TRACE_UPLOAD=false`, `GROK_DISABLE_AUTOUPDATER=1`, with web fetch, subagents and memory off.
- **Claude import:** by default Grok reads `~/.claude` (CLAUDE.md, skills, MCPs, hooks, settings and past Claude sessions), plus `~/.agents` and Cursor/Codex. Both TOML files pin `[compat.claude]`, `[compat.cursor]` and `[compat.codex]` to false, and the helper also runs grok with a sealed empty HOME (`%LOCALAPPDATA%\grok-iso-home`, with `GROK_HOME` pointing at the real `~/.grok`). Running plain `grok` yourself still sees `~/.agents` skills and agents.
- **Tools:** headless edits need `--always-approve`, so the helper passes an allow-list (`--tools read_file,search_replace,write,list_dir,grep,todo_write`) and removes `search_tool,use_tool,run_terminal_command`. Tested 2026-11-27 (grok 1.0.92, model grok-4.7): asked to run `whoami`, Grok had no shell tool and only edited the file.
- **Sandbox:** `--sandbox workspace` is NOT enforced on Windows (grok warns "no sandbox enforcement for this platform"); the tool allow-list and the throwaway copy are the real limits.
- **Debug:** `HELPER_GROK_DEBUG=1 helper code --grok …` prints Grok's event stream (tool calls, stop reason).
- **Account:** `auth.json` showed `coding_data_retention_opt_out: true` after login. Check usage with `/usage` inside grok (`grok usage` doesn't work yet).
- **Interactive use:** `grok` on PATH is `~/.local/bin/grok.cmd`, a sealed launcher (empty HOME at `%LOCALAPPDATA%\grok-iso-home` with `.gitconfig` copied in, telemetry, crash reports and auto-update off). `~/.grok/bin` was removed from the User PATH on purpose. This matters because Grok imports `~/.claude/settings.json` permission rules with no compat switch to stop it; under the launcher it sees only the 10 deny rules in `~/.grok/config.toml`.
- **Per-project skills:** `<project>/.agents/skills/<name>` (junction from `~/.agents/skills/<name>`); they load once the folder is trusted. The home library is hidden (`[skills] ignore`). Bundled `resume-claude/codex/cursor` are disabled.
- **MCPs:** `grok mcp add <name> -- <command> <args>` (user level) or `[mcp_servers.<name>]` in `<project>/.grok/config.toml` (needs folder trust).
- **Official keys confirmed in `~/.grok/docs/user-guide/26-config-reference.md` (1.0.92):** `features.telemetry`, `telemetry.trace_upload`, `features.remote_fetch`, `harness.disable_workspace_teleport` (per-turn workspace snapshots), `diagnostics.error_reporting`. `harness.disable_codebase_upload` is not in the 1.0.92 docs but is kept.
- One-time: `/privacy opt-out` inside grok; on grok.com, Settings > Data, turn off "Improve the model".
- Check: `grok inspect` lists the loaded configs. Recheck the pins after any manual `grok update`.
- Optional backstop: firewall-block `storage.googleapis.com` for grok.exe.

## Codex CLI (OpenAI), trusted tier
- **Questions (`helper ask --codex`):** `codex exec --sandbox read-only --skip-git-repo-check --ephemeral` from an empty folder, prompt on stdin. Took 6 s on 2026-12-19.
- **Allowance:** the `rate_limits` entry in the newest `~/.codex/sessions` file, shown by `helper status`. It is as old as the last saved run, and `ask` runs are not saved.
- Installed 2026-11-30: `npm i -g @openai/codex` (0.172.0). Logged in with ChatGPT (`codex login status`). Free plan: limits aren't published (reportedly about 30 min of work); check `/status` or chatgpt.com/codex/settings/usage.
- **Privacy:** in ChatGPT settings → Data controls, turn off "Improve the model for everyone" (it covers Codex on personal plans).
- **`~/.codex/config.toml`:** `[features] memories = true`, `[mcp_servers.context7]` (url, no key: anonymous rate limit), `[mcp_servers.playwright]` (global `@playwright/mcp` cli.js with `--isolated`), `[windows] sandbox = "unelevated"`. Skills load from `~/.agents/skills` on their own.
- **How the helper runs it:** `codex exec --sandbox workspace-write` in the history-free copy, with network on, `web_search="live"` and `windows.sandbox="unelevated"`, and with its real HOME, so skills, MCPs, memory and sessions all work. Secret-looking env vars are stripped first.
- **Windows gotchas (tested 2026-12-01):**
  - Without `windows.sandbox`, workspace-write quietly drops to read-only ("command blocked by policy", "workspace is read-only").
  - The sandbox can't launch Store app aliases ("CreateProcessAsUserW failed: 5" on `WindowsApps\pwsh.exe`). The helper removes `WindowsApps` from Codex's PATH, so it uses Windows PowerShell 5.
  - Verified: commands run, files are created in the copy, and a write to `%USERPROFILE%` is denied.
- **Interactive use:** plain `codex` in a terminal works as a normal coding agent with the same config.
