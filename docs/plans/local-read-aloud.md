# Plan: read aloud with a voice on Eva's machine (#1253)

## Why

Read aloud (#1252) uses the browser's voice. Its quality changes with each device, and some phones have poor voices.
The person asked to choose the engine in Settings: the browser's voice, or a model on Eva's machine. Voice notes
already run whisper.cpp on the machine, so the audio never leaves it. The local voice follows the same pattern.

## What the person sees

- Settings › Personalize › Read aloud gets an **Engine** choice: "This device" (the browser) or "Eva's computer".
- With "Eva's computer":
  - The card says whether the speech program is on the machine. If not, an **Install** button installs it, with a
    progress bar. This works from the phone.
  - Each language has a voice list. Each voice shows its size, and **Download and use** or **Use**. A download shows
    its progress.
  - The test text plays with the chosen voice.
- An answer reads with the voice of the detected language. The bar, the drag, the speed and the highlight work as
  with the browser's voice.
- If the program or the voice of a language is missing, that part reads with the browser's voice, and the bar says why.

## How it works

### Core

- **Program:** Piper, version `2023.11.14-2`, the last release with ready builds for Linux x64, Linux arm64 and
  Windows x64. It is a C++ program with no Python. It installs in the shared programs folder, as whisper.cpp does
  (`~/.local/lib/piper`, `%LOCALAPPDATA%\Programs\piper`).
- **Voices:** the Piper voices on Hugging Face, pinned to revision `v1.0.0`. The newer files hold phonemes of two
  characters, and Piper `2023.11.14-2` refuses them ("Phonemes must be one codepoint"): checked in this session.
  Each voice is about 63 MB. A voice downloads only when the person picks it. Voices live in `<home>/speech/`, per
  instance, as the whisper models do.
- **Synthesis:** `src/core/voice/speaker.ts`. Piper reads the text on stdin and writes a WAV file in a private
  temporary folder, which is deleted after the run (lesson 123). `ProcessRunner` returns stdout as text, so the
  audio goes through a file. One part at a time, through a queue, with a timeout.
- **API:**
  - `POST /api/speech` `{ text, voice }` gives `audio/wav`. Text is limited in length.
  - `GET /api/speech-voices` lists the voices, with downloaded, in use, progress and problem.
  - `POST /api/speech-voices/:id` downloads a voice in the background. `DELETE` removes it.
  - `POST /api/speech/install` installs Piper.
- **Status:** `readAloudLocal` in the status, so the page knows whether the local engine can speak.

### Web

- `src/frontends/web/client/read-aloud-local.ts`: a second `Speech` for the player. It asks the core for the
  audio of each part, keeps the next part ready (lookahead), and plays them in order with an `<audio>` element.
  The speed is the `playbackRate`. The highlight moves by an estimate inside each part: the share of the audio
  played gives the share of the characters.
- The player picks the engine for each reading. A missing voice falls back to the browser's voice for that part.

## Gaps

1. **G1 Program.** Piper `2023.11.14-2` (archived C++ builds), `piper1-gpl` (the maintained Python version, through
   uv), or another engine such as sherpa-onnx or Kokoro?
2. **G2 Checksums.** The voice list gives MD5 only, and Eva checks SHA-256 elsewhere. Pin SHA-256 values in the
   code, as for the whisper models? The Piper release has no GitHub digest either.
3. **G3 Home of the chosen local voice.** The vault (one setting for every device, as the rest of `readAloud`), or
   the machine (the voices are files on the machine)?
4. **G4 Voices offered.** A short list in the code, one or two per language, or every voice of the pinned list?
5. **G5 Speed.** `playbackRate` in the browser (one audio for every speed), or Piper's `--length_scale` (new
   audio at each speed)?
6. **G6 Seam.** The `Speech` seam of the player cancels to pause and restarts from a word. For the local engine,
   a restart means a new synthesis. Add an optional pause and resume to the seam, and a lookahead?
7. **G7 Engine key.** `readAloud.engine: "browser" | "local"` in the vault, with `browser` by default? The tolerant
   read keeps unknown keys, so an older Eva does not drop it.
8. **G8 Platforms.** Windows arm64 and macOS have no build that fits. Say that the local voice is not available
   there, and keep the browser's voice?
9. **G9 Limits.** The longest text of one request, the timeout of one synthesis, and one synthesis at a time,
   shared or not with the voice notes?
10. **G10 Install.** Install Piper from the Read aloud card, or from the Versions card as the voice notes do, or
    both?

## Decisions

Three agents (two mid-tier, one top-tier) checked each gap. The person answered G1 and G10.

1. **G1 Program: Piper `2023.11.14-2`.** The person chose it. It is a ready-built program, as lesson 71 asks, and
   it ran here. Its project is archived: Eva owns the pin. sherpa-onnx reads the same voices and stays an option
   for later, such as for Windows arm64.
2. **G2 Checksums: SHA-256 pinned in the code** for each Piper build and for each voice file, as `voice-models.ts`
   does. The voices are pinned to commit `375a0fe641dea077c2a47b4e9a056d6da521eed3` (tag `v1.0.0`), because a
   tag can move. All pinned files matched their published MD5 when hashed.
3. **G3 Home of the chosen voice: the machine** (`config.json`), next to `voice.modelPath`. The voice files are
   on the machine, and a satellite has its own files. Each language with no choice uses its first downloaded voice,
   so the default needs no setting.
4. **G4 Voices offered: a short list in the code**, one or two medium voices for each of the eight languages:
   `en_US-lessac`, `en_GB-alba`, `es_ES-davefx`, `es_MX-claude`, `ca_ES-upc_ona`, `fr_FR-siwis`,
   `de_DE-thorsten`, `it_IT-paola`, `pt_BR-faber`, `pt_PT-tugão`, `nl_NL-pim`, `nl_BE-nathalie`. Each id is
   plain ASCII, so a file name on Windows has no accent.
5. **G5 Speed: `playbackRate`.** One audio serves every speed.
6. **G6 Seam: extend `Speech`, keep one player.**
   - `SpokenPart` gets the whole text of its part and the offset of the first word, so the local engine asks for
     the audio of the whole part once and starts at a share of it. A pause, a drag or a new speed inside a part
     needs no new synthesis.
   - `Speech` gets an optional `prepare(part)` for the lookahead of the next part.
   - A routing `Speech` picks the local engine or the browser's voice for each part, so the player stays the same.
7. **G7 Engine key: `readAloud.engine`**, `browser` or `local`, in the vault, with `browser` by default. A new
   key with a default needs no migration.
8. **G8 Platforms: Linux x64, Linux arm64 and Windows x64.** Elsewhere the install says that no build fits, the
   card says so, and the browser's voice reads. macOS is not first-class here.
9. **G9 Limits.**
   - Synthesis has its own queue, apart from the voice notes: one part at a time.
   - At most 1,000 characters for each request (parts are about 160), or the route answers 413.
   - A timeout of 30 seconds plus 50 ms for each character.
   - A request that the page dropped, such as after Stop, leaves the queue without a run.
   - Voice downloads and the Piper install use the shared install lock.
10. **G10 Install: both places.** The person chose an Install button in the Read aloud card and in the Versions
    row, with one route and one installer.

### Facts the agents added

- **Program path:** Eva looks for Piper at each synthesis (a machine setting, the PATH, then her own copy), so an
  install needs no restart.
- **Two files for each voice:** the `.onnx` model and its `.onnx.json` config. Each has its checksum and the same
  safe rename.
- **Audio files:** lesson 123 keeps voice audio out of lasting files. The WAV of a part lives in a private temporary
  folder and is deleted at once, even on a failure, as in the transcriber.
- **iOS:** Safari plays `<audio>` only after a press, so the unlock at Send also unlocks the audio element.
- **API rules:** the new routes check the token, `Host` and `Origin` as all routes do. The voice id must be one of
  the list, never a path.
- **Scope:** the web app only. Telegram and the terminal do not read aloud.
- **Windows:** the text goes to Piper as UTF-8 through stdin. A test on a real Windows computer becomes an issue
  with the `requires-human-intervention` label.
