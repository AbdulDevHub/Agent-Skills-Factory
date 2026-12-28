---
name: bedtime-handoff
description: 'Hands the current work to an online Claude Code session so the laptop can be shut off: writes a handoff file, commits and pushes the current branch, starts a cloud session with claude --cloud, then gives the link and says whether it is safe to shut the laptop. Use when the user types /bedtime-handoff or asks to hand this off for the night, carry on online or in the cloud, or keep the work going with the laptop off. Not for a plain commit or push, or for a mention of bedtime with no request to continue the work.'
---

# Bedtime Handoff

Run this in the main conversation, never in a subagent: the handoff is written from what was just worked on.

The cloud session starts from a fresh clone of the GitHub remote at the current branch. It normally sees only what was pushed, so the push comes first and is checked before the session starts. The exception: if Claude Code cannot clone from GitHub (for example, the Claude GitHub App is not installed on the repo), it may upload the local repo instead, with every branch and any uncommitted changes to tracked files.

```text
Handoff progress:
- [ ] 1 Repo can be handed off
- [ ] 2 HANDOFF.md written
- [ ] 3 Committed, pushed, and the push checked
- [ ] 4 Cloud session started, or command printed
- [ ] 5 Link and laptop verdict given
```

## 1. Check the repo

Find the repo the work was done in, which may not be the current folder, and run every command below from its root. A cloud session covers one repo: if the work spans several, ask which one continues online and list the others as not handed off.

Run `git status` (the long form, because the short one hides a merge in progress), `git branch --show-current` and `git remote -v`. If there is no GitHub remote, no current branch (detached HEAD), or a merge or rebase is in progress, stop: say what is wrong, how to fix it, and that the laptop should stay on.

Finish or stop the edit in hand so the files are in a consistent state. Note any job still running on this computer (build, render, server, subagent), because it dies with the laptop.

## 2. Write the handoff file

Write `HANDOFF.md` in the repo root, replacing an earlier handoff. If a file of that name holds something else, use `HANDOFF-CLOUD.md` and that name everywhere below.

The reader has the repo and nothing else: not this conversation, `~/.claude` (global rules, skills, memory), ignored files such as `.env`, or programs on this computer. So use paths relative to the repo and spell out what it could not find for itself. Adapt this outline and drop empty sections:

```markdown
# Handoff

## Goal
What the user wants, and how to tell it is finished.

## Done
What changed, in which files, and what was actually tested. Say what was not.

## Left
What is unfinished, broken or failing, with the exact error.

## Next Steps
1. Ordered and concrete: file, change, and the command that checks it.

## Decisions and Rules
Choices the user made, approaches already ruled out and why, and user rules that are not in the repo (such as commit style).

## Needs the User
Anything that needs a secret, a login, this computer or the user's decision. Skip these and carry on with the rest.
```

Never put keys, passwords or personal information in it: it is committed, and the repo may be public.

Done when each next step could be started by someone who never saw this conversation.

## 3. Commit and push

1. Stage the work and the handoff file by name. Leave out files that look unrelated or private, and list them in the final reply, since the cloud session will not have them.
2. Look through `git diff --cached` and any commits not yet pushed for secrets and personal information. If something looks private, stop and ask before committing or pushing.
3. Commit with the `gitmoji-commit` skill if it is available, otherwise in the repo's own style. That skill ends without pushing; here the user asked for the push, so carry on to the next item. Mark unfinished work as work in progress. If a hook fails, fix the cause; never skip the hook.
4. If the work is unfinished and the branch is a `main` branch that deploys (GitHub Pages, Vercel, Render, a deploy workflow), stop and ask the user before pushing, because the push would put it live. If you cannot tell whether it deploys, say so and ask.
5. Push with `git push -u origin <branch>`, using the GitHub remote's name if it is not `origin`. Never force. If the push is rejected, stop and report it; pulling or merging is the user's call.
6. Check the push:

```bash
git rev-parse HEAD
git ls-remote origin refs/heads/<branch>
git ls-files HANDOFF.md
git status --porcelain
```

Done when the first two show the same commit, the third prints the file name, and the status does not list the handoff file (if it does, an older handoff was pushed). If a check fails, return to step 3 and do not start the cloud session.

If the status shows a tracked file that was left out as private, stop before step 4: it could be uploaded. Name the file and ask whether to stash it or whether uploading it is fine.

## 4. Start the cloud session

Run this once from the repo root, with a 2-minute limit:

```bash
claude --cloud "Read HANDOFF.md and carry on with the next steps. Commit and push to a new branch as you go."
```

It is not confirmed that this works from inside a local session, so judge by the output:

- **A session link (`https://claude.ai/code/...`) or session ID is printed:** it started. Read the rest of the output too: `Branch <name> is not on GitHub` means it started from older code, so say so and do not start another without asking. With only an ID, give the ID and https://claude.ai/code, not a link you built.
- **It fails or is blocked** (needs a terminal, not signed in, permission denied): do not look for another way to run it. Give the error in one line and the command for the user to paste.
- **It times out or ends with no link:** it may have started anyway. Do not run it again, because that could start a second session on the same work. Ask the user to look at https://claude.ai/code first and paste the command only if no new session is there.

When the user has to paste it, print the exact command in a code block of its own, and say to run it in a new terminal opened in the repo folder (give the path).

## 5. Report

Lead with the verdict, then the link, the branch and commit pushed, and anything left behind (files not pushed, local jobs, items under Needs the User).

| Situation | Verdict |
|---|---|
| Push checked, session link or ID in hand with no branch warning, no needed job running here | **Safe to shut the laptop** |
| Push checked, but the user has to paste the command or look for the session | **Not yet.** Safe once the session is open at claude.ai/code |
| Session started from another branch or older code | **Not yet.** Say what it is missing |
| Push checked, but a needed job is still running here | **Not yet.** Name the job |
| Push failed or not checked | **Keep the laptop on.** The work is only on this computer |

Never invent a link or call it safe on a guess: the user is about to turn the computer off.
