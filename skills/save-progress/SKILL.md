---
name: save-progress
description: 'Saves where the current work stands so a fresh chat can pick it up from one short line, then says exactly what to type there. Updates the project''s own progress file when it has one, otherwise keeps one short memory note per topic, and replaces old state instead of adding to it. Use when the user types /save-progress, says "save progress", "wrap up", "I will continue tomorrow" or "I will continue in a new chat", or asks whether it is safe to close or clear the chat. Not for moving work to an online session with the laptop off (bedtime-handoff), and not for a plain commit.'
argument-hint: "[anything to add, e.g. commit too, then shut down]"
---

# Save Progress

The user is about to close this chat. The next one knows only what is on disk, so write down what it could not work out for itself, and nothing else.

Do this in the main chat, never in a subagent: only this chat knows what happened. Text typed after the command adds to the request ("commit too", "continue with the audio part first").

## 1. Get to a clean stop

- Finish or undo the edit in hand. Start nothing new.
- Stop servers and jobs this chat started, unless the user wants one left running. If a job must finish first, say so: closing the chat may kill it.
- Check the real state (`git status`, the files, the last test result) instead of trusting memory of the chat.

## 2. Pick one home

Use the first that fits. Never write the same state in two places.

| Situation | Home |
|---|---|
| The project has a progress file (`context/PROGRESS_TRACKER.md`, or one its AGENTS.md or CLAUDE.md names) | That file, in its own format |
| This work already has a memory note | That note |
| Anything else: no project, setup work, research, a repo with no progress file | A new memory note, `continue-<topic>.md`, with one line in `MEMORY.md` |
| The work is finished, with nothing left | No new note. See "Finished work" below |

- **A long plan already in a file** stays there: tick off its progress and point to it.
- **Work across several projects:** each project's state goes in its own progress file, and one memory note says which comes next.
- **No memory folder in this setup:** use `PROGRESS.md` in the project and say so.
- **Other chats may be saving too.** Read the file again right before writing, and change only the part about this work.
- Do not set up a progress file or context folder just to save. Offer it if the project clearly needs one.

## 3. Write it

Keep what applies, drop the rest:

- **Next:** the first thing to do, concrete enough to start at once (file, change, command that checks it), then the rest in order.
- **State:** what works and what is half-done or failing, with the exact error. Say what was not tested.
- **Decisions:** what the user chose or turned down, and why. Approaches that failed.
- **Waiting on the user:** logins, choices, things to look at.
- **Where:** paths, branch, links, the plan file.

Rules that keep it small:

- **Replace, don't append.** Rewrite the state as it is now. Delete steps that are done and state that is no longer true. In a session log, add one short entry and fold old ones into a line.
- Leave out what the code, git history or project docs already show, and the story of the chat.
- Aim for under 40 lines in a memory note. If it needs more, the detail belongs in a plan or project file that the note points to.
- Lasting lessons and preferences go where the user's setup keeps them, not in the progress note.
- Use full dates, not "tomorrow". No keys or passwords. A progress file inside a repo may be public, so keep personal details out of it.

The `MEMORY.md` line carries the trigger, so parallel topics never mix:

`- [Audio Agent](continue-audio-agent.md) — when the user says "continue audio agent", read this; next: level the click sounds`

**Finished work:** delete its `continue-` note and index line if this work had them, after moving anything still useful to its proper home. In a progress file, move it out of the open items.

## 4. Check it

Read the saved text as if you had never seen this chat. Could you start the first step without asking anything? Does each path exist? If not, fix it.

## 5. Commit only if asked

Commit when the user asked for it here or the project's rules say to. Otherwise leave the changes and say what is uncommitted. Never push unless asked.

## 6. Reply

Keep it to a few lines:

1. Whether it is safe to close the chat, and if not, what is still running.
2. The line to type in the new chat, in a code block, and the folder to open if it is not this one. A project whose progress file loads by itself needs only `continue`; a memory note needs its topic, such as `continue audio agent`.
3. What comes next, in one line, then anything uncommitted or waiting on the user.

If the user also asked to sleep or shut down the computer, do that last, after the save is checked.
