# Setup and config reference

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
- **GitHub's own models:** omit the provider settings and pass `--model <name>`. This spends the student plan's AI credits; check with `/usage` or `/model` in an interactive `copilot` session.
- **Config:** `copilot config --list` and `copilot help config`.

## Antigravity (agy): the user runs it, never Claude
- **Version:** 1.1.22.
- **Commands:**
  - `agy models` lists the models.
  - `agy --model <id>` picks one.
  - `agy --mode plan` plans only.
  - `agy -p "<prompt>" --output-format json` runs headless, for the user's own scripts.
- **Rules:** Google's FAQ says wrapping `agy` inside third-party coding agents is not supported, and that using Claude Code with an Antigravity login can get the account suspended. For a third-party agent, Google recommends an AI Studio or Gemini Enterprise key instead.
- **What Claude does instead:** `helper handoff` writes a prompt for the user to paste.

## Ollama
- **Version:** 0.32.13. Models: gemma4:e4b, gemma4:e2b-it-qat, qwen2.5-coder:7b, nomic-embed-text.
- **On this laptop:** use embeddings only (`nomic-embed-text`). Start it with `ollama serve`; the API is `http://localhost:11434/v1`.
- **On the MacBook later:**
  - Pull a strong coding model.
  - Add it to the FreeLLMAPI fallback chain (or point `COPILOT_PROVIDER_BASE_URL` at Ollama directly).
  - Remove the "Ollama off" note from `SKILL.md`.

## Files
- **Code:** `~/.claude/skills/free-helpers/helper.mjs`. The launchers are `~/.local/bin/helper` (bash) and `helper.cmd` (PowerShell/cmd).
- **Data:** `~/.claude/helpers/`:
  - `config.json` (key, aliases)
  - `blocklist.txt`
  - `log.jsonl`
  - `handoffs/`
  - `runs/` (code copies and diffs; `helper code --list` removes copies older than a week)
  - `models-snapshot.json` and `state.json`
- **Weekly model watch:** the SessionStart hook in `~/.claude/settings.json` runs `helper models --check --quiet`.

## Grok Build (xAI), privacy-locked

Added 2026-11-27. The user doesn't trust xAI, so the CLI runs only through `helper code --grok`.
- Install: the user runs xAI's official PowerShell installer from `https://x.ai/cli/install.ps1` (auto mode blocks Claude from running it). It puts `grok.exe` and `agent.exe` in `~/.grok/bin`.
- Login: `grok login` (X or Grok account; free tier with unpublished limits).
- Privacy pins (keys from community traffic analysis of grok 0.2.93, not from xAI's docs):
  - `~/.grok/config.toml`: `[features] telemetry = false`, `web_fetch = false`; `[telemetry] trace_upload = false`; `[harness] disable_codebase_upload = true`; `[cli] auto_update = false`.
  - Not `requirements.toml`: xAI manages it, and `grok login` deleted the copy we pinned (2026-11-27).
  - The helper refuses to run without them and forces `GROK_TELEMETRY_ENABLED=false`, `GROK_TELEMETRY_TRACE_UPLOAD=false`, `GROK_DISABLE_AUTOUPDATER=1`, with web fetch, subagents and memory off.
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
- Installed 2026-11-30: `npm i -g @openai/codex` (0.172.0). Logged in with ChatGPT (`codex login status`). Free plan: limits aren't published (reportedly about 30 min of work); check `/status` or chatgpt.com/codex/settings/usage.
- **Privacy:** in ChatGPT settings → Data controls, turn off "Improve the model for everyone" (it covers Codex on personal plans).
- **`~/.codex/config.toml`:** `[features] memories = true`, `[mcp_servers.context7]` (url, no key: anonymous rate limit), `[mcp_servers.playwright]` (global `@playwright/mcp` cli.js with `--isolated`), `[windows] sandbox = "unelevated"`. Skills load from `~/.agents/skills` on their own.
- **How the helper runs it:** `codex exec --sandbox workspace-write` in the history-free copy, with network on, `web_search="live"` and `windows.sandbox="unelevated"`, and with its real HOME, so skills, MCPs, memory and sessions all work. Secret-looking env vars are stripped first.
- **Windows gotchas (tested 2026-12-01):**
  - Without `windows.sandbox`, workspace-write quietly drops to read-only ("command blocked by policy", "workspace is read-only").
  - The sandbox can't launch Store app aliases ("CreateProcessAsUserW failed: 5" on `WindowsApps\pwsh.exe`). The helper removes `WindowsApps` from Codex's PATH, so it uses Windows PowerShell 5.
  - Verified: commands run, files are created in the copy, and a write to `%USERPROFILE%` is denied.
- **Interactive use:** plain `codex` in a terminal works as a normal coding agent with the same config.
