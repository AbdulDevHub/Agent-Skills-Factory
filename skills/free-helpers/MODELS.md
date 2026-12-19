# What each free model is good for

Update this file when a "Research new model …" upgrade item is applied. Keep each entry short and give its source.
Last reviewed: 2026-12-19.

## What each trusted helper runs today (2026-12-19)
The jobs in `SKILL.md` fit these models. The user follows the news and says when a helper gets a better one; don't check for it. When they do: update this table, the place where the model is set, and the "Who does what" table in `SKILL.md` if the new model earns a bigger or smaller job.

| Helper | In use | Also offered | Where it is set |
|---|---|---|---|
| Antigravity (agy 1.6.1) | Gemini Helium High for questions and code; Helium Low to pass on picture prompts; Nano Banana for the pictures | Helium XHigh; Gemini 4 Hydrogen, Low to XHigh | fixed in `vendors.mjs` (`runAgy`) and `helper.mjs` (`image`) |
| ChatGPT (codex-cli 0.179.0, free plan) | GPT-6 Luna, high effort: "fast and affordable, for easier tasks", about Haiku level | GPT-5.6 Luna (legacy) | fixed in `~/.codex/config.toml`, so a new model needs a change there |
| Grok (1.0.92) | Grok 4.6 | Grok 4.5 | Grok's own default, so it moves by itself |

`--model <id>` tries another one for a single run.

## What's live in the hub (tested 2026-12-19)
Keys: AI Studio, Groq, NVIDIA NIM and OpenRouter. The user limits each key to the models below (dashboard → Keys); the rest of the hub's list says "no usable key". Cerebras (needs a card) and Mistral (paid) were skipped.

Each model got the same four small tests: a four-step sum, reading tricky JavaScript, finding two planted data-loss bugs, and sorting five lines into strict JSON.

| Alias | Model | Provider | Result on 2026-12-19 |
|---|---|---|---|
| `smart` (the default), `code` | `nemotron-3.5-super-vl` | OpenRouter | 4 of 4 right, 2 to 58 s. About 50 requests/day |
| `fast` | `qwen3.8-27b` | Groq | 2 of 4, about 1 s: misread the JavaScript and missed a bug. 250 requests/day. Simple bulk work only, and let it show its work |
| `ultra` | `glm-5.3-flash` | NVIDIA | 4 of 4, with the best bug list of all, but 90 to 135 s even for one word. For a hard question that can wait, never for bulk |
| `gemini` | `gemini-flash` | AI Studio | Unreliable: 2 of 4 tries answered, after about 30 s; the others timed out or hit "high demand". 20 requests/day |
| none | `gemini-4-hydrogen` | AI Studio | No answer in three tries. Antigravity has this model too, so use it there |

- `poolside-laguna-s-2.1` is still ticked on the OpenRouter key but was withdrawn; harmless.
- A model that fails falls back to `auto`, which is usually Qwen: check the `answered by` line.
- No image or embedding models are available with these keys. Images go through `helper image` (Nano Banana in Antigravity).

## Gemini 3.8 Flash (alias `gemini`; AI Studio free key via FreeLLMAPI; also in Antigravity as Low/Medium/High)
- **Good at:**
  - Coding and agent benchmarks close to Claude Opus 5: DeepSWE v1.1 is 73.7% vs 74.0%, Terminal-Bench 2.1 is about 90%, and SWE-Bench Pro is 61.6%.
  - SVG and animated-SVG output: reviews rate it highly, and Google staff reportedly trained for it.
  - Long multi-step tasks for little money.
- **Weak at:**
  - Long terminal or computer-use work: Terminal-Bench 4.0 is 19% vs Opus 5's 52%, and OSWorld-2.0 is 59% vs 75%.
  - It hallucinates, uses a lot of tokens at high effort, and its output needs polish.
- **Free limits:**
  - AI Studio key: about 20 requests/day and 5/min for 3.8 Flash (check the AI Studio console). Save it for jobs where Gemini matters.
  - Antigravity's weekly quota is separate and reached with `helper ask --agy`.
- **Images:** Nano Banana (Gemini image) works in Antigravity: `helper image`. The hub has no image model for the AI Studio free key (checked 2026-10-30).
- **Sources:** [DataCamp](https://www.datacamp.com/blog/gemini-3-8-flash-cyber), [Google Cloud guide](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-3-8-flash), [302.AI review](https://medium.com/@302.AI/gemini-3-8-flash-review-googles-smartest-flash-yet-eea96b31e076), [HN thread](https://news.ycombinator.com/item?id=49537553), [free-tier thread](https://discuss.ai.google.dev/t/gemini-3-8-flash-free-tier-20-rpd-is-too-limited-for-practical-evaluation/180609)

## Antigravity free plan (`helper image`, `helper ask --agy`, `helper code --agy`)
- **Models (agy 1.6.1, 2026-12-19):** `gemini-helium-*` and `gemini-4-hydrogen-*`, each low, medium, high and xhigh. The helper uses `gemini-helium-high` for questions and code, and `gemini-helium-low` for pictures, where the text model only passes the prompt on.
- **Quota:** weekly; `helper status` shows it. About 2% a question, 3 to 4% a picture.
- **Pictures:** Nano Banana, about 55 s each, JPG, 1344x756 for 16:9 and 1024x1024 for square. Good painted and photographic looks.
- **Use it for:** pictures, ideas for and reviews of big plans (the user's smartest free model), and things built from scratch. It usually finishes those within its allowance, but runs out fast when it has to change a project Claude built (the user, 2026-12-19).

## Grok and ChatGPT as reviewers (tested 2026-12-19)
Both got 35 lines of made-up code with faults planted in the backup, clean-up, refund and sign-in parts.
- **Grok (default model):** named every planted fault with the right line and cause. 3 min 50 s. Its allowance is thought to be about 1 million tokens a week; 15% was used after this test and a few small ones (the user, 2026-12-19). `helper status` can't show it.
- **ChatGPT (Codex, free plan):** found the same areas, but only hinted at the wrong time unit that deletes files after 43 minutes instead of 30 days. 48 s. The free plan serves GPT-6 Luna: treat it like Haiku (the user, 2026-12-19). It may still give first-draft ideas and review plans.

Code reviews stay with Claude all the same (the user, 2026-12-19).

## Provider limits
- **Groq:** fastest, about 30 requests/min.
- **NVIDIA NIM:** about 40 requests/min, with credits.
- **OpenRouter `:free`:** about 50 requests/day with no credit.
- **Not set up:**
  - Cerebras: needs a card.
  - Mistral: paid.
- **More capacity:** add a model or provider in the FreeLLMAPI dashboard, then update the aliases in `~/.claude/helpers/config.json`.
- **Sources:** [FreeLLMAPI catalogue](https://freellmapi.co/models.html), [awesome-freellm-apis](https://github.com/open-free-llm-api/awesome-freellm-apis), [toolhalla guide](https://toolhalla.ai/blog/best-free-ai-apis-2026)

## Rules of thumb
- **SVG, icons and animations:** ask Gemini first (`helper ask --agy`), then Claude reviews and fixes.
- **Bulk text work:** use `fast`. **Reasoning or review:** use `smart`.
- **Real code that matters:** Claude writes it. Helpers are for drafts, boilerplate and second opinions.
