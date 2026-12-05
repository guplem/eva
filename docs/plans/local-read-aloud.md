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

(Filled in step 3.)
