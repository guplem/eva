# Plan: Telegram is ready for real use (#1382)

Seven sub-agents checked the Telegram front end against the Bot API docs (10.5) and with scenario tests.
This plan groups their findings. Each group has one owner, who works red-green and adds its tests in new files.

## Gaps

None is open. The person gave the agent each decision, by what gives the best experience. The issue lists the choices as assumptions.

## Group 1: sending

Files: `telegram-sender.ts`, `telegram-format.ts`, `telegram-api.ts`, `test/support/fake-telegram.ts`.

- Split an answer by its length after the conversion, so a wide table never passes 4096 characters. Repeat the table header in each part.
- Fall back to plain text on any 400 of `sendMessage`, not only on "can't parse entities".
- Try again after a 5xx answer, within the send budget. Try an upload again after a 429.
- Never cut inside a surrogate pair.
- Let only the last part of an answer make a sound.
- Tell the bot when a topic is gone ("message thread not found", "TOPIC_CLOSED", "TOPIC_DELETED"), so it forgets the topic and sends the message to the main chat with the chat's name.
- Make the fake Telegram strict: text length after parsing, HTML that Telegram accepts, lone surrogates, an unchanged edit, an unknown message, an unknown or deleted topic, `callback_data` of 1 to 64 bytes, the limits of `setMyCommands`, the topic name, the text of `answerCallbackQuery`, a chat with no topics, a 5xx helper, a webhook 409, `migrate_to_chat_id`, and a button press on a message that Telegram no longer gives (`date: 0`).

## Group 2: polling, pairing and setup

Files: `telegram-poll.ts`, `telegram-start.ts`, `telegram-state.ts`, the run loop and the pairing in `telegram-bot.ts`, `src/main.ts`, the Settings card, the setup docs, `eva status`.

- Call `deleteWebhook` before the first poll, and again when a 409 names a webhook.
- Show a problem at once when Telegram refuses the token (401 or 404).
- Stop handling updates once `stop()` ran, and keep `stop()` short.
- Follow `migrate_to_chat_id`, in an error and in a service message: move the pairing and the topics to the new id.
- Show a problem when the person blocked the bot (403).
- Take the pairing code in any letter case and as `/start <code>`. After 5 wrong codes, stay silent to that chat for 15 minutes.
- After the pairing, say what to do next, and send the open problems.
- Say nothing useful to another member of the paired group: no chat id.
- Start the bot when the person saves the token, with no restart of Eva. Stop it when they remove the token.
- Show no pairing code in `eva status` without a token. Tell a satellite that the hub runs Telegram.
- Say in the setup guide and on the card how topics work in a private chat and in a group.

## Group 3: incoming messages

Files: `telegram-messages.ts`, `telegram-updates.ts`, `telegram-files.ts`, the forward paths of `telegram-bot.ts`.

- Gather an album (`media_group_id`) into one message for Eva.
- Give Eva the quoted text of a reply.
- Treat a text as a command only when its first word is a command of Eva. Send any other text to Eva. Read a command in any letter case. Ignore a command for another bot.
- Answer an edited text with one sentence.
- Read a voice note and download a file outside the poll loop, in order for each chat.
- Take a plain text as the answer to the one open question of its chat. With an open permission request, say to press a button.
- Answer a button whose message Telegram no longer gives in the right place, or say that it expired.

## Group 4: permission requests, questions and the end of a turn

Files: the approval and answer parts of `telegram-bot.ts`, `telegram-questions.ts`.

- Say "This request is closed." for a button of a closed request, and remove its buttons, also after a restart.
- Shorten a long request, so its result always shows.
- Say "Stopped" for a request that `/stop` closed.
- Make a sound at the end of each turn. When the last text was silent or missing, send "Done.".
- Stop "typing" while Eva waits for the person.
- Name the waiting requests in `/status`, with a button that shows them again.
- Send a request or a question for a gone topic to the main chat.

## Group 5: commands

Files: `telegram-chats.ts`, `telegram-schedules.ts`, `telegram-remote-access.ts`, `telegram-texts.ts`, the command handlers of `telegram-bot.ts`, `src/core/remote-access/steps.ts`.

- Put the chat's id in the Delete button.
- Keep the main chat when the bot may not create a topic, and name the missing right.
- Keep the person's words in a reply to the vault news. Start one upgrade for two taps.
- Give `/link` a text for the phone, with a button that turns phone access on.
- In `/new`: check a busy chat first, keep the text after the command as the first message, and leave a link in the source topic.
- In `/chats`: take search words, and say how many more chats exist.
- Limit `/logs`. Ask before `/schedules` removes a schedule.
- Let `/stop` stop the running run of a schedule topic. Say when a waiting message still runs next.
- Add a button to each `/projects` result that opens a chat in the project.

## After the groups

- Merge the groups, run `bun run check`, and review as `make-change` says.
- Update `docs/guide/reference.md`, `docs/guide/setup.md` and `README.md` with each changed fact.
- Open an issue for a person: check the bot with a real Telegram.
