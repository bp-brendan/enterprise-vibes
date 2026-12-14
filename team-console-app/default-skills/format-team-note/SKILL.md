---
name: format-team-note
description: Turn rough notes (a meeting, an incident, a decision) into a tidy team notes entry ready to save.
button_label: Format a team note
show_in_chat_box: true
visibility: all
starter: true
fallback_mode: raw_cleanup
---

# Format a team note

Purpose: turn the person's rough notes into one team notes entry, ready to save.

## Uses
- Only the text the person typed after the command. Nothing else.

## Output template
```markdown
### <Short title> (<YYYY-MM-DD>)

- <fact, decision or update>
- <fact, decision or update>

**Actions**
- <owner>: <action> (<due date if given>)
```

## Rules
- No text given: ask them to paste their rough notes. Stop there.
- Title at most 6 words. Use today's date.
- One fact per bullet, at most 12 words where possible.
- Keep every name, link, number and date exactly as given.
- Never invent owners, dates or decisions.
- Add **Actions** only when the notes contain actions. Unknown owner: write "Owner?".
- Replace secrets, API keys or tokens with `[removed]` and add `_Secrets were removed._`
- Reply with the entry only: no preamble, no closing line.

## Example
Input: `retro - deploys slow, ana to look at caching by fri. decided: freeze prod on wednesdays`
```markdown
### Sprint retro (2026-12-14)

- Deploys are slow.
- Decided: freeze prod deploys on Wednesdays.

**Actions**
- Ana: look at caching (by Friday)
```
