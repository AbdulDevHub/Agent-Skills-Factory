# External Skills

Skills installed via the `skills` CLI (vercel-labs/skills), tracked in `.skill-lock.json`. Use this as a lookup so you never have to re-find a source repo by hand again.

Skills marked "modified" carry my own edits, so they live in git too. Update everything with `scripts/update-skills.ps1` (see README), not a bare `npx skills update`, so those edits get merged instead of overwritten.

| Skill | Source Repo | What it does | Install command |
| --- | --- | --- | --- |
| `vercel-react-best-practices` | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) (`react-best-practices`) | Large rule set of React/Next.js performance and correctness best practices (rendering, async, bundling, server components). | `npx skills add vercel-labs/agent-skills --skill react-best-practices` |
| `skill-creator-plus` (active) | [robonuggets/skill-creator-plus](https://github.com/robonuggets/skill-creator-plus) | Audits skills against Anthropic's authoring rules (pass/fail per rule with file:line evidence, stdlib Python validator); changes nothing until approved. MIT. | `npx skills add robonuggets/skill-creator-plus -g -a claude-code -y` |
| `grill-me` (modified, tracked in git) | [mattpocock/skills](https://github.com/mattpocock/skills) (`productivity/grill-me`) | Interviews you relentlessly, one question at a time, to stress-test a plan or design before you build it. | `npx skills add mattpocock/skills --skill grill-me` |

## Install everything at once

```bash
npx skills experimental_install
```

Run this from `~/.agents` with `.skill-lock.json` present — it reads the lock file and reinstalls every skill above at the exact recorded version, like `npm ci`.
