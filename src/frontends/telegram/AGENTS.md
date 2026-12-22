# Telegram bot

- Give a new subject its own `telegram-<subject>.ts`, and build it in `telegram-wiring.ts`. `telegram-bot.ts` only reads the updates, checks who sent each one, and picks its handler.
- The poll loop handles one update at a time. Run slow work through `TelegramBackground`, so `/stop` still answers.
- Nobody awaits the handler of a chat event. Send what follows an event through `TelegramOutbox`, or a later block can overtake an earlier one.
- Never take or reset a chat while it runs a turn (lesson 49).
- Only a chat with no topics can reset the main chat. For any other refusal of a new topic, keep the main chat and tell the person why (lesson 61).
- Send an answer as Telegram's HTML, with plain text as the fallback. Never use MarkdownV2 (lesson 58).
- Never show or log the URL of a Telegram call: it holds the bot token (lesson 95).
- Keep the data of a button at 64 bytes or less (lesson 62).
