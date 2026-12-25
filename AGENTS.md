# Agent-Skills-Factory

Verify: none

- Removing a skill: delete its folder, its link in `~/.claude/skills` or `skills-disabled`, its `.skill-lock.json` entry, and its rows in README.md and External Skills.md. Then commit. Push only after I confirm.
- Updating external skills: check first whether I edited it. Edited skills are tracked in git and updated only through `scripts/update-skills.ps1` (merge), never a plain reinstall or pull. Unmodified external skills stay uncommitted.
- Merging or rewriting skills from several sources: settle the scope with /probe-my-brain first, replace the old skill under the same name, track it here. Writing-style skills: voice-first minimal edits, final text plus a short "What changed", a voice sample only when given.
- Examples in skills and docs use only details present in the example input. Never invent facts, names or numbers. Run the reviewer-agent on new skills.
- Keep must-follow rules in the first 5,000 tokens of SKILL.md; move long material to `references/`.
- Before adding a skill, check whether it fits inside an existing one and suggest that merge; many skills are hard for the owner to keep track of. Suggest removing ones no longer used.
- Skill names sound natural in a spoken sentence, and triggers use the owner's plain wording ("help me plan this out"). Offer a few names and let the owner pick. Check that none matches a built-in command, which hides the skill (`/ship` did); check again if one vanishes after an update.
- Design or technique advice merged from other people's skills is worded as reference points, not hard rules: it may be wrong, and newer models may do better without it.
- `ublock-lite-filters` is kept here as an archive copy only, with no link in `~/.claude/skills`: the owner uses it through their Claude account in Chrome. Its YouTube examples are approved for this public repo (2026-12-25).
