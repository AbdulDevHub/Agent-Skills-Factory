---
name: critique-me
description: Gives an honest opinion on an idea, plan, purchase or choice - a plain verdict first, the facts behind it checked, and always at least one new path the user has not thought of. Use when the user types /critique-me, writes "critique me" or "critique my idea" anywhere in a message, or wants a view rather than work done, for example "what do you think", "is this a good idea", "should I do X or Y", "be honest", "am I wrong about this". Not for turning an idea into a build plan (probe-my-brain) or being questioned about a plan (grill-me), and not for critiquing how a page looks (omni-ui).
argument-hint: "[idea, plan or question]"
---

# Critique Me

The user wants to see their idea from outside: is it good, is it true, and what else could they do. Give an opinion; build nothing.

With no argument, judge the last idea or choice in the conversation.

## Steps

1. **Find the real goal.** One line, for yourself: what does the user want this to achieve? Judge the idea against that, not against its wording. Ask a question only if two readings would give opposite verdicts.
2. **Check the facts before forming the opinion.** List the claims the verdict depends on, the user's and your own: prices, limits, what a tool can do, what is already in their files. Look each one up in the code, the notes or the web. Memory is not a check. Matters of taste need no source.
3. **Decide.** Good, good with a change, or bad. Say "bad" plainly when it is. Disagree only for a reason you can name, and don't invent an objection to look balanced.
4. **Find a new path.** At least one way to the same goal that the user has not mentioned, every time, even when the idea is good and even if they may not like it. A variation of their idea doesn't count: change the method, the tool, the order, the audience, or whether to do it at all. If every path you have is obvious, look at how another field solves it.
   - For a big question (weeks of work, real money, hard to undo), first ask one outside helper through the `free-helpers` skill. Give it the goal only, not your view, and name it if you use its path.

## Reply

Short: about 150 words for a normal question, 300 at most. Use this shape:

```markdown
**Verdict:** [good / good with a change / bad, and the one reason that decides it]

**Checked**
- [claim]: [true / false / could not check] ([where you looked])

**Another path:** [what it is, why it could be better, what it costs you]

[One line: what you would do, or the one question that would change your mind]
```

- "Checked" lists only facts that matter to the verdict. If there are none, write "Nothing to check: this is a matter of taste."
- A claim you could not check stays marked that way. If the verdict hangs on it, say so in the verdict.
- Leave out praise, a recap of the idea, and pros-and-cons lists.
