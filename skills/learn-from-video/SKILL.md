---
name: learn-from-video
description: "Learn from YouTube videos directly: download with the user's StreamForge yt-dlp, get a timestamped transcript (captions, or local Whisper when YouTube blocks them), cut frame contact sheets to read slides and on-screen text, extract the useful info, then delete every downloaded file. The tools and model live in the user's Frame Foundry studio. Use when the user shares YouTube links and asks to extract, summarise, learn from or apply what a video says, or says 'watch this video', 'what does this video say', 'pull the useful info from'."
---

# Learn From Video

Hand the job to the **`video-learner-agent`** subagent (since 2026-12-01). It runs the Frame Foundry studio's `pnpm ff learn` (StreamForge yt-dlp, captions or local Whisper, frame sheets), studies the transcript and slides, deletes every download, and returns short bullets. Long transcripts stay out of the main chat.

1. Start `video-learner-agent` with the URLs and what the user wants from them (a summary, the prompts shown, the tools named, how to apply it to a project).
2. Relay its bullets. When the user wants it applied (a skill, notes, a project), propose the exact changes yourself and follow the user's normal approval flow; credit the source (video title and author) where the target keeps sources.

If the agent is unavailable, run the tool directly; the agent file (`~/.claude/agents/video-learner-agent.md`) has the full steps:

```bash
pnpm --dir "C:/Users/kokok/.claude/frame-foundry" ff learn URL [URL ...] --out "<scratchpad>/videos"
```

Then read `<id>.meta.md`, `<id>.txt` and the `<id>_frames/` sheets, and delete the `--out` folder with a literal absolute path before replying.
