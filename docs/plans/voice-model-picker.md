# Plan: choose the voice model in Settings (#1236)

## Why

Voice notes use the whisper model at `voice.modelPath`. The install button (#338) downloads only `ggml-base.bin`. That model makes many errors in Spanish and Catalan. To change it, the person must download a file by hand and edit `config.json`. That needs a terminal, and Eva must work from a phone.

## What changes

- A fixed list of models in `src/core/voice/voice-models.ts`: `base`, `small` (`ggml-small-q5_1.bin`) and `large-v3-turbo` (`ggml-large-v3-turbo-q5_0.bin`). Each has a file name, a download address pinned to one Hugging Face commit, a SHA-256 checksum, a size and a speed hint.
- The models live in the home's `voice/` folder, where the install already puts `ggml-base.bin`.
- Core: `Eva.voiceModels()` lists the models: on disk or not, in use or not, and the progress of a download. `Eva.chooseVoiceModel(id)` downloads a missing model, then saves `voice.modelPath` on the machine. `Eva.deleteVoiceModel(id)` deletes a model that is not in use.
- The download streams to a `.download` file and checks the checksum as it goes. A half-written file never looks ready. The install button uses the same download for `base`.
- The next voice note uses the new model without a restart.
- API: `GET /api/voice-models`, `POST /api/voice-models/<id>` (choose), `DELETE /api/voice-models/<id>`.
- Web: a "Voice notes" card with the models as a list of options. Each shows its size and speed hint, and a Delete button when it is on disk and not in use. The download shows a `ProgressBar` with its share.
- Docs: `docs/guide/reference.md` and `docs/guide/how-eva-works.md`.

## Gaps

1. **Where the card goes.** Settings has no voice section. The "Voice note language" search entry links nowhere.
2. **The speed hint.** Fixed words from the measurements, or a benchmark on the machine.
3. **How the next note uses the new model.** Rebuild the transcriber, or let it read the path at each note.
4. **How the page sees the progress.** The choose request waits for the end while the page polls the list, or the request starts the download and returns.
5. **Locks.** Share the tool install lock, and refuse while a chat runs a turn, or not.
6. **A custom model path.** What the card shows when `voice.modelPath` names a file that is not in the list.
7. **The setting write.** Through the settings API, or only through the new route.

## Decisions

(Filled in after the gap review.)
