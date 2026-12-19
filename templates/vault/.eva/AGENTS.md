# .eva

Eva's configuration for this vault. It is not notes: never file notes here.

| Path | Holds |
| --- | --- |
| `assistant.md` | The person's rules for Eva: how she behaves, her tone, her habits. A preference such as "no summary on weekends" goes here. |
| `settings/settings.json` | Settings: time zone, language of the answers, units, the clock (12h or 24h) and the first day of the week. The person changes them in Eva's Settings page, or with `eva settings set`. |
| `settings/text-actions/`, `settings/saved-prompts/` | The menu of the message box in the web app. Each item is one Markdown file, and its file name is its name in the menu. A text action is a prompt that rewrites the typed text. It can start with a header between two `---` lines, with `model: haiku`, `sonnet` or `opus`. A saved prompt is a text that the person puts in the box. |
| `settings/chat-names.md` | The person's rules for naming chats. |
| `Things/` | Eva's own work: the Things that she does by herself at set times, as `.thing.md` files. Change them only with `eva things --eva`, as the `eva-work` skill says. |
| `skills/` | Skills that the person wrote. A skill here wins over Eva's own skill with the same name. |
| `scratch/` | Files sent to a chat or received from it. Git ignores it, and Eva empties it each week. Copy a file worth keeping to its place in the vault. |
| `pages/` | Pages of the chats that the person saved or pinned. Git saves them. Edit a page here when the person asks for a change. Never move or delete one. |
| `machines/` | The open problems of each computer. Eva writes them. Delete a file here only when the person asks, for a computer that no longer runs Eva. |
| Everything else | Files that Eva manages by herself. Never edit them. |
