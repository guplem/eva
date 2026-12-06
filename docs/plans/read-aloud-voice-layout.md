# Plan: one clear voice layout in the Read aloud card (#1269)

## Goal

Give both read aloud engines one layout: a section for each language that opens, with a row for each voice. Each row plays a set sample, and has real buttons.

## Decisions

- **Labels.** The Voice choice says **Browser voice** and **Pre-computed audio**. The person asked for these names.
- **Defaults.** `defaultReadAloud.autoRead` becomes `voiceNote`. `scope` stays `last`. A vault that saved `never` keeps it. No migration: the stored names do not change, and the person loses nothing.
- **One section per language.** A `<details>` for each language to read, as the rules box and the guide already use. Its summary shows the language, the voice in use, or a warn pill "No voice".
- **One row per voice.** The name, a muted detail (size, "online"), a Play button, then the buttons of `ModelButtons` for a Piper voice, or a Use button and an In use pill for a browser voice.
- **Buttons that look like buttons.** `ModelButtons` uses `soft small` buttons with an icon, and Delete uses `outline small` with the trash icon. The voice notes model card shares it, so both cards change together (one component, one look).
- **Sample.** A new `VoicePreview` (`read-aloud-preview.ts`) plays the set paragraph of the language with one named voice. A browser voice speaks through `speechSynthesis`. A Piper voice comes from `POST /api/speech` with `voice`, which the server already takes. A second press stops it. The free text box goes away.
- **First use downloads a voice.** `SpeechVoiceChooser.voiceToRead(language)` starts the download of the first voice of a language with no voice on the disk, when Piper is there and no other download runs. `Eva.speakText` uses it. The part still fails with `voice_unavailable`, so the browser voice reads it, as now.
- **Warning.** With pre-computed audio, a language with no voice on the disk shows a warning in its section, with a Download button for its first voice.

## Gaps

None left: the person gave the layout and the names. The agent chose the label "Browser voice", both the warning and the download on first use, and the removal of the free text.
