# Plan: archive a chat until a time (#1521)

## Parts

1. **The record.** A chat gets `remindAt`, the time that the person chose, and `remindedAt`, the last time that it came back. Both are ISO times or null. An older Eva reads such a chat as archived.
2. **The change.** `POST /api/sessions/<id>/archive` takes `remindAt` with `archived: true`. A time in the past is refused.
3. **The return.** The background tick, once a minute, brings each due chat back: not archived, the last turn unseen, and one `session_archived` event with `reminder: true`.
4. **The notices.** `ChatNotifications` sends a push on that event. The Telegram bot sends a line to the main chat.
5. **The menu.** A `MenuItem` can hold `items`: a submenu that takes the place of the menu, with a row that goes back.
6. **The list.** The archived list shows the chats that wait in a group at the top, with the time of their return.

## Gaps, and how they close

- **The word:** "Remind me later". The problems already have "Remind me tomorrow" (#1315).
- **The hour of a day choice:** 09:00 on the clock of the device, from `snoozeEnd` (#1315).
- **A message from Eva in a chat that waits:** it brings the chat back, because an answer must not hide in the archive. The reminder stays, because only the person ends it.
- **The kind of the push:** `schedules`, which already covers a reminder. A new kind would miss each device that stored its own choice.
- **The place in the list after the return:** by the time of the return. By its last message, an old chat would come back at the bottom.
