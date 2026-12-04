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

1. **A "Voice model" card in Updates,** item `voice-model`, under the Versions card. The voice install row and the search words for voice already live there. The model is a file of this machine, like the tools. Add a search entry for it.
2. **Fixed words,** relative to the other models, such as "Fastest. Makes many errors." No seconds: they change with the machine. A benchmark needs the model on disk first, and the issue marks it as a guess.
3. **The transcriber reads the voice settings at each note** through a getter, so one queue stays. `voice.modelPath` joins `liveSettingKeys`. Voice notes count as on when the live settings name a model.
4. **The POST starts the download and returns.** `GET /api/voice-models` carries `receivedBytes` and `totalBytes` and the last error. The page polls it each second while a download runs. `tailscale serve` can close a long request (`UpdatesSection.tsx`).
5. **Share `toolInstallRuns`** with the tool installs. Do not refuse while a chat runs a turn: a new model file replaces nothing in use.
6. **A custom path shows as the model in use, by its file name only.** It has no Delete button. Delete touches only a listed file in the home's `voice/` folder, never the model in use.
7. **Only the new route writes the setting,** through `LiveSettings.update`. The core builds the path from the model id. The page never sends a path.

Risks that the review found:

- The 180-second transcribe timeout is too short for `large-v3-turbo` on a CPU. Make it grow with the length of the audio.
- Do not hold 574 MB in memory: write each chunk to the `.download` file and hash it as it goes.
- The 10-minute total download timeout is too short on a slow line. Stop the download only when no bytes arrive for a minute.
- Windows refuses to delete a file that whisper-cli holds. Answer "try again" instead of an error.
- Each instance keeps its own models, as today. A shared folder would make "in use" cover every instance.
