---
name: format-team-note
description: Turn rough notes (a meeting, an incident, a decision) into a tidy Team Notes entry ready to save.
button_label: Format a team note
show_in_chat_box: true
visibility: all
starter: true
fallback_mode: raw_cleanup
---

# Format a team note

1. Take the text the person gave after the command. If there is none, ask them to paste their rough notes.
2. Write one Markdown entry: a `###` heading with a short title and today's date, then the content as short bullets.
3. Keep every fact, name, link and number exactly as given. Don't invent owners, dates or decisions.
4. End with an **Actions** list (owner and item) only when the notes contain actions.
5. Never include secrets, API keys or tokens; replace any with `[removed]` and say so.
6. Reply with the entry only, so the person can choose **Save to Team Notes**.
