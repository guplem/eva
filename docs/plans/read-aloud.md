# Plan: read aloud in the web app (#1252)

## Goal

Eva's answers get a "Read aloud" button. A bar at the bottom of the bubble shows the place, and a drag moves the reading. The word being said shows highlighted.

## Decisions

- **Engine.** The browser's `speechSynthesis` (the person chose two engines; #1253 adds the local model). It needs no install, starts at once, and reports each word through `boundary` events.
- **Settings home.** The person chose the vault for speed, scope, automatic reading and languages: `readAloud` in `settings.json`, read tolerantly as `chatSuggestions` is (#1182). The voice of each language stays in `localStorage`, as the cue levels do (`client/cues.ts`).
- **Parts.** The page splits the text into paragraphs, then into whole sentences of about 200 characters. Each part is one utterance. Chrome cuts a long utterance after about 15 seconds, so short parts also avoid that bug.
- **Language.** Each paragraph gets a language from a count of common words, among the chosen languages. A paragraph with no clear winner takes the language of the paragraph before it, then the first chosen language.
- **Seek.** The bar moves by words. Pause and seek cancel the speech and start again from a word. `speechSynthesis.pause()` is not reliable on Android.
- **Time.** The browser gives no audio length, so the times are estimates from the characters and the speed.
- **Highlight.** The CSS Custom Highlight API marks a DOM range, so the rendered Markdown stays as it is. A browser without it reads with no highlight.
- **Code blocks** are not read.
- **Scope `turn`.** The earlier messages are rendered off the page, read first, and have no highlight.
- **Automatic reading.** It starts when the stored answer takes the place of the live answer in this page (`takeShown(answerKey)`), only while the page is visible. `voiceNote` needs the last message sent from this page to hold text from a voice note.
- **One player.** One module-level player reads one answer at a time. A new start stops the old one.
- **Testable parts** live in `.ts` modules with a speech seam: text parts, language, voices, the player. The DOM walk lives in the `.tsx` file.
