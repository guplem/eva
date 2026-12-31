/**
 * The read aloud settings (#1252). The vault holds the engine, the speed, the scope, the automatic reading and the
 * languages, so every device reads the same way. Each browser keeps its own voice for each language, and Eva's
 * computer keeps its Piper voices (#1253). Both engines show one section for each language, with a row for each
 * voice and a sample to play (#1269).
 */
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { downloadShare } from "../../../cli/client.ts";
import { api, type SpeechVoicesState } from "../api/api.ts";
import { ButtonSpinner, FactsSkeleton, ProgressBar } from "../ui/Loading.tsx";
import { ModelButtons, useModelDownloads, type Note } from "./model-downloads.tsx";
import {
  autoReadChoices,
  baseLanguage,
  readAloudFrom,
  readAloudLanguages,
  readAloudEngines,
  readAloudScopes,
  readAloudSpeeds,
  type AutoRead,
  type ReadAloudEngine,
  type ReadAloudScope,
  type ReadAloudSettings,
} from "../../../../shared/read-aloud.ts";
import { Icon } from "../ui/icons.tsx";
import {
  canReadAloud,
  forgetReadAudio,
  previewVoice,
  refusePreview,
  stopPreview,
  useBrowserVoices,
  useVoicePreview,
} from "./ReadAloud.tsx";
import { previewKey } from "./read-aloud-preview.ts";
import { setReadAloudSettings } from "./read-aloud-settings.ts";
import { languagesToRead } from "./read-aloud-text.ts";
import { readChosenVoices, saveChosenVoice, voiceFor, voicesOf, type ChosenVoices } from "./read-aloud-voices.ts";
import { Card, ChoiceChips, errorText, type SettingsContext } from "../settings/SettingsParts.tsx";

const scopeLabels: Readonly<Record<ReadAloudScope, string>> = {
  last: "The last message",
  turn: "Every message of the turn",
};

const autoReadLabels: Readonly<Record<AutoRead, string>> = {
  never: "Never",
  voiceNote: "After a voice note",
  always: "Always",
};

/** The text that the Play button of a voice reads, in the language of the voice. */
const sampleTexts: Readonly<Record<string, string>> = {
  en: "Hello, I am Eva. This is how I read my answers aloud.",
  es: "Hola, soy Eva. Así leo mis respuestas en voz alta.",
  ca: "Hola, sóc l'Eva. Així llegeixo les meves respostes en veu alta.",
  fr: "Bonjour, je suis Eva. Voici comment je lis mes réponses à voix haute.",
  de: "Hallo, ich bin Eva. So lese ich meine Antworten laut vor.",
  it: "Ciao, sono Eva. Così leggo le mie risposte ad alta voce.",
  pt: "Olá, eu sou a Eva. É assim que leio as minhas respostas em voz alta.",
  nl: "Hallo, ik ben Eva. Zo lees ik mijn antwoorden voor.",
};

function sampleOf(language: string): string {
  return sampleTexts[baseLanguage(language)] ?? sampleTexts["en"] ?? "";
}

const engineLabels: Readonly<Record<ReadAloudEngine, string>> = {
  browser: "Browser voice",
  local: "Pre-computed audio",
};

const engineChoices = readAloudEngines.map((engine) => ({ value: engine, label: engineLabels[engine] }));
const scopeChoices = readAloudScopes.map((scope) => ({ value: scope, label: scopeLabels[scope] }));
const autoReadChoiceList = autoReadChoices.map((choice) => ({ value: choice, label: autoReadLabels[choice] }));
const languageChoices = readAloudLanguages.map((language) => ({ value: language.code, label: language.name }));

function languageName(code: string): string {
  return readAloudLanguages.find((language) => language.code === baseLanguage(code))?.name ?? code;
}

export function ReadAloudCard({ context }: { readonly context: SettingsContext }): ReactElement {
  const [settings, setSettings] = useState<ReadAloudSettings>(() => readAloudFrom(context.settings.config.readAloud));
  // The settings can load again while the page is open, such as after a change on another device. A key would draw
  // the card again at each save and close each open section, so the card takes the saved settings when they change.
  const saved = JSON.stringify(context.settings.config.readAloud);
  useEffect(() => {
    setSettings(readAloudFrom(JSON.parse(saved)));
  }, [saved]);
  // A sample must not go on after the person leaves Settings.
  useEffect(() => stopPreview, []);
  const change = (next: Partial<ReadAloudSettings>): void => {
    // A sample of the other engine would go on with no Stop button on the page.
    if (next.engine !== undefined && next.engine !== settings.engine) stopPreview();
    const merged = { ...settings, ...next };
    setSettings(merged);
    setReadAloudSettings(merged);
    void context.saveNow({ readAloud: merged });
  };
  const languages = languagesToRead(settings.languages, context.settings.config.language, navigator.languages);
  // A speed that a hand edit of the vault file saved gets its own chip, so a chip always shows the speed in use.
  const speedChoices = [...new Set<number>([...readAloudSpeeds, settings.speed])]
    .sort((first, second) => first - second)
    .map((speed) => ({ value: String(speed), label: `${String(speed)}×` }));
  return (
    <Card
      item="read-aloud"
      title="Read aloud"
      description="Eva reads her answers with a voice of the browser, or with audio that her computer makes. A bar at the bottom of the answer shows the place, and you drag it to move. Your vault keeps these settings for every device."
    >
      <ChoiceChips
        label="Voice"
        value={settings.engine}
        choices={engineChoices}
        hint={
          settings.engine === "browser"
            ? "The voices of the browser on each device. They need no download, but they change from device to device."
            : "Eva makes the audio on her computer, so each device hears the same voice. Each voice is a download."
        }
        onChange={(engine) => change({ engine })}
      />
      <ChoiceChips
        label="Speed"
        value={String(settings.speed)}
        choices={speedChoices}
        onChange={(speed) => change({ speed: Number(speed) })}
      />
      <ChoiceChips label="Read" value={settings.scope} choices={scopeChoices} onChange={(scope) => change({ scope })} />
      <ChoiceChips
        label="Read by itself"
        value={settings.autoRead}
        choices={autoReadChoiceList}
        hint="Eva reads a new answer by herself only in the page that sent the message, while you see the page."
        onChange={(autoRead) => change({ autoRead })}
      />
      <ChoiceChips
        label="Languages"
        multiple
        value={settings.languages}
        choices={languageChoices}
        hint={
          settings.languages.length === 0
            ? `None chosen: Eva uses her answer language and the languages of this browser (${languages.map(languageName).join(", ")}).`
            : "Eva finds the language of each paragraph among these."
        }
        onChange={(chosen) => change({ languages: chosen })}
      />
      {settings.engine === "local" ? (
        <LocalVoices languages={languages} chosen={settings.languages.length > 0} speed={settings.speed} />
      ) : (
        <BrowserVoices languages={languages} speed={settings.speed} />
      )}
    </Card>
  );
}

/** The frame of the voices: a title and a hint, then one section for each language. */
function VoiceList({ hint, children }: { readonly hint: string; readonly children: ReactNode }): ReactElement {
  return (
    <div className="field" role="group" aria-label="Voices">
      <span className="field-label">Voices</span>
      <span className="field-hint">{hint}</span>
      {children}
    </div>
  );
}

/**
 * The voices of one language. The summary names the voice in use, or warns. A section with a warning starts open,
 * so the person sees what to do. A sample that did not play shows its problem in the section of its voice.
 */
function VoiceLanguage({
  language,
  inUse,
  warning,
  voiceKeys,
  children,
}: {
  readonly language: string;
  /** The name of the voice in use, or null. */
  readonly inUse: string | null;
  /** What the person must know, such as a voice to download, or null. */
  readonly warning: string | null;
  /** The preview keys of the voices of the section. */
  readonly voiceKeys: readonly string[];
  readonly children: ReactNode;
}): ReactElement {
  // Only the first draw opens the section: a later change must not close a section that the person opened.
  const [startsOpen] = useState(warning !== null);
  const { problem, failed } = useVoicePreview();
  const shownProblem = failed !== null && voiceKeys.includes(failed) ? problem : null;
  return (
    <details className="voice-language" open={startsOpen}>
      <summary>
        <span className="voice-language-name">{languageName(language)}</span>
        {warning !== null ? (
          <span className="pill dot warn">No voice</span>
        ) : (
          inUse !== null && <span className="voice-language-voice">{inUse}</span>
        )}
        <Icon name="down" className="fold-chevron" />
      </summary>
      {warning !== null && <div className="callout warning">{warning}</div>}
      {shownProblem !== null && (
        <div role="status" className="callout warning">
          The sample did not play: {shownProblem}
        </div>
      )}
      <ul className="voice-rows">{children}</ul>
    </details>
  );
}

/** One voice: its name, a detail, the Play button and the buttons that manage it. */
function VoiceRow({
  name,
  detail,
  play,
  children,
}: {
  readonly name: string;
  readonly detail: string;
  readonly play: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <li className="voice-row">
      <span className="voice-row-name">
        {name}
        <span className="voice-row-detail">{detail}</span>
      </span>
      <span className="voice-row-actions">
        {play}
        {children}
      </span>
    </li>
  );
}

/** Plays the sample of one voice, or stops it. */
function PlayButton({
  engine,
  voiceId,
  voiceName,
  language,
  speed,
  unavailable = null,
}: {
  readonly engine: ReadAloudEngine;
  readonly voiceId: string;
  readonly voiceName: string;
  readonly language: string;
  readonly speed: number;
  /** Why the voice cannot play now, such as a voice that is not downloaded, or null. */
  readonly unavailable?: string | null;
}): ReactElement {
  const playing = useVoicePreview().playing === previewKey(engine, voiceId);
  const press = (): void => {
    if (playing) stopPreview();
    else if (unavailable !== null) refusePreview(engine, voiceId, unavailable);
    else previewVoice({ engine, voiceId, text: sampleOf(language), rate: speed });
  };
  return (
    <button
      type="button"
      className="soft small"
      // Not `disabled`: a press must say why the voice cannot play, with the problem sound.
      aria-disabled={unavailable !== null}
      aria-label={playing ? `Stop the sample of ${voiceName}` : `Play a sample of ${voiceName}`}
      onClick={press}
    >
      <Icon name={playing ? "stop" : "play"} />
      {playing ? "Stop" : "Play"}
    </button>
  );
}

/** The voices of this browser for each language. They need no download. */
function BrowserVoices({
  languages,
  speed,
  insteadOfLocal = false,
}: {
  readonly languages: readonly string[];
  readonly speed: number;
  /** True when the browser reads because Eva's computer cannot: the card then offers no other engine. */
  readonly insteadOfLocal?: boolean;
}): ReactElement {
  const voices = useBrowserVoices();
  const [chosen, setChosen] = useState<ChosenVoices>(readChosenVoices);
  if (!canReadAloud())
    return (
      <p className="callout warning" role="status">
        {insteadOfLocal
          ? "This browser cannot read aloud either. Use another browser."
          : "This browser cannot read aloud. Choose pre-computed audio, or use another browser."}
      </p>
    );
  return (
    <VoiceList hint="Each device has its own voices. This browser keeps its choice for each language.">
      {languages.map((language) => {
        const options = voicesOf(voices, language);
        const inUse = voiceFor(voices, language, chosen);
        return (
          <VoiceLanguage
            // Chrome lists its voices a moment after the page opens. The section draws again then, so an empty first
            // list does not open every section with a false warning.
            key={`${language}-${String(voices.length > 0)}`}
            language={language}
            inUse={inUse?.name ?? null}
            warning={
              voices.length > 0 && options.length === 0
                ? `This browser has no voice for ${languageName(language)}.`
                : null
            }
            voiceKeys={options.map((voice) => previewKey("browser", voice.id))}
          >
            {options.map((voice) => (
              <VoiceRow
                key={voice.id}
                name={voice.name}
                detail={voice.local ? voice.lang : `${voice.lang}, online`}
                play={
                  <PlayButton
                    engine="browser"
                    voiceId={voice.id}
                    voiceName={voice.name}
                    language={language}
                    speed={speed}
                  />
                }
              >
                {voice.id === inUse?.id ? (
                  <span className="pill dot live ready">In use</span>
                ) : (
                  <button
                    type="button"
                    className="soft small"
                    onClick={() => {
                      saveChosenVoice(baseLanguage(language), voice.id);
                      setChosen(readChosenVoices());
                    }}
                  >
                    <Icon name="check" />
                    Use
                  </button>
                )}
              </VoiceRow>
            ))}
          </VoiceLanguage>
        );
      })}
    </VoiceList>
  );
}

function megabytes(bytes: number): string {
  return `${String(Math.round(bytes / 1_000_000))} MB`;
}

function speechVoiceDone(state: SpeechVoicesState, id: string): Note {
  if (state.problem !== null) return { ok: false, text: state.problem };
  const voice = state.voices.find((one) => one.id === id);
  return { ok: true, text: `Eva now reads ${languageName(voice?.language ?? "")} with ${voice?.name ?? id}.` };
}

/**
 * The voices on the disk of the languages that the person turned off (#1351). The Voices list hides them, so this card
 * names them and deletes them all with one tap, to free space.
 */
function UnusedVoices({
  voices,
  busy,
  onDeleting,
  onDeleted,
}: {
  readonly voices: readonly SpeechVoicesState["voices"][number][];
  /** True while a download or another request runs: the button only looks off. */
  readonly busy: boolean;
  /** Tells the list that the deletes run, so its buttons look off too. */
  readonly onDeleting: (deleting: boolean) => void;
  /** Reads the list again after the deletes. */
  readonly onDeleted: () => void;
}): ReactElement {
  /** The share of the voices that the run handled, or null when no run goes on. */
  const [progress, setProgress] = useState<number | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const deleting = progress !== null;
  const bytes = voices.reduce((total, voice) => total + voice.sizeBytes, 0);
  const count = (number: number): string => `${String(number)} ${number === 1 ? "voice" : "voices"}`;
  const deleteAll = async (): Promise<void> => {
    if (busy || deleting) return;
    const all = [...voices];
    setProgress(0);
    onDeleting(true);
    setNote(null);
    let freed = 0;
    let done = 0;
    let problem: string | null = null;
    // One request at a time: the server deletes the files of one voice for each request.
    for (const [index, voice] of all.entries()) {
      try {
        const answer = await api.deleteSpeechVoice(voice.id);
        if (answer.ok) {
          done += 1;
          freed += voice.sizeBytes;
        } else problem ??= answer.message;
      } catch (error) {
        problem ??= errorText(error);
      }
      setProgress((index + 1) / all.length);
    }
    const deleted = `Deleted ${count(done)} and freed ${megabytes(freed)}.`;
    setNote(
      problem === null
        ? { ok: true, text: deleted }
        : { ok: false, text: done === 0 ? problem : `${deleted} ${problem}` },
    );
    setProgress(null);
    onDeleting(false);
    onDeleted();
  };
  return (
    <>
      {voices.length > 0 && (
        <div className="callout callout-action" role="group" aria-label="Voices of languages that are off">
          <span>
            {count(voices.length)} of languages that are off {voices.length === 1 ? "takes" : "take"} {megabytes(bytes)}
            . Delete {voices.length === 1 ? "it" : "them"} to free space.
          </span>
          <button
            className="outline small"
            aria-disabled={busy || deleting}
            aria-busy={deleting}
            onClick={() => void deleteAll()}
          >
            {deleting ? <ButtonSpinner share={progress} /> : <Icon name="trash" />}
            {deleting ? "Deleting…" : `Delete ${count(voices.length)}`}
          </button>
        </div>
      )}
      {deleting && <ProgressBar label="Deleting the voices of languages that are off…" share={progress} />}
      {note !== null && (
        <div role="status" className={note.ok ? "callout" : "callout warning"}>
          {note.text}
        </div>
      )}
    </>
  );
}

/** Piper and its voices on Eva's computer (#1253): an install, then one voice for each language to read. */
function LocalVoices({
  languages,
  chosen,
  speed,
}: {
  readonly languages: readonly string[];
  /** True when the person chose the languages, not this browser. */
  readonly chosen: boolean;
  readonly speed: number;
}): ReactElement {
  const downloads = useModelDownloads<SpeechVoicesState, string>({
    read: api.speechVoices,
    choose: api.chooseSpeechVoice,
    remove: api.deleteSpeechVoice,
    done: speechVoiceDone,
  });
  const { state, note, problem } = downloads;
  // The voices that read now, as one text: a read of the list during a download gives a new list of the same voices.
  const reading =
    typeof state === "string"
      ? state
      : state.voices
          .filter((voice) => voice.inUse)
          .map((voice) => voice.id)
          .join();
  useEffect(forgetReadAudio, [reading]);
  const [installing, setInstalling] = useState(false);
  const [installNote, setInstallNote] = useState<Note | null>(null);
  const [deletingUnused, setDeletingUnused] = useState(false);
  const install = async (): Promise<void> => {
    setInstalling(true);
    setInstallNote(null);
    try {
      const result = await api.installReadAloud();
      setInstallNote({ ok: result.ok, text: result.message });
    } catch (error) {
      setInstallNote({ ok: false, text: errorText(error) });
    } finally {
      setInstalling(false);
      downloads.reload();
    }
  };
  if (state === "loading") return <FactsSkeleton label="Reading the voices of Eva's computer…" rows={3} />;
  if (state === "failed")
    return <div role="status">Eva could not read the voices of her computer. Open this page again to retry.</div>;
  if (!state.supported)
    return (
      <>
        <div role="status" className="callout warning">
          Piper, the program that makes the audio, has no build for Eva's computer. Eva reads with the browser voice.
        </div>
        <BrowserVoices languages={languages} speed={speed} insteadOfLocal />
      </>
    );
  const download = state.download;
  const downloading = state.voices.find((voice) => voice.id === download?.id);
  const share = download === null ? null : downloadShare(download);
  // Only the languages that Eva reads: the Languages choice above adds one.
  const shown = [...new Set(languages.map(baseLanguage))];
  // With no language chosen, the languages come from this browser, and another device can read others. So only a
  // choice of the person makes a voice unused.
  const unused = chosen ? state.voices.filter((voice) => voice.onDisk && !shown.includes(voice.language)) : [];
  // During the deletes of the unused voices, the buttons of each voice only look off, as during a download.
  const rowDownloads = deletingUnused ? { ...downloads, busy: true, press: () => undefined } : downloads;
  return (
    <>
      {!state.piper && (
        <>
          <div className="callout warning">
            Eva's computer needs Piper, the program that makes the audio. It takes about 25 MB.
          </div>
          <div className="button-row">
            <button className="primary" disabled={installing} aria-busy={installing} onClick={() => void install()}>
              {installing && <ButtonSpinner />}
              {installing ? "Installing Piper…" : "Install Piper"}
            </button>
          </div>
          {installing && <ProgressBar label="Installing Piper. This can take a few minutes." />}
        </>
      )}
      {installNote !== null && (
        <div role="status" className={installNote.ok ? "callout" : "callout warning"}>
          {installNote.text}
        </div>
      )}
      <UnusedVoices voices={unused} busy={downloads.busy} onDeleting={setDeletingUnused} onDeleted={downloads.reload} />
      <VoiceList hint="Eva keeps these voices on her computer. Choose one for each language, and delete the others to free space.">
        {shown.map((language) => {
          const options = state.voices.filter((voice) => voice.language === language);
          const inUse = options.find((voice) => voice.inUse && voice.onDisk) ?? null;
          const first = options[0];
          const warning =
            inUse !== null || first === undefined
              ? null
              : !state.piper
                ? `Eva's computer has no voice for ${languageName(language)} yet. Install Piper, then download one.`
                : // After a failed download, the first reading starts no other one: the server waits for a press here.
                  state.problem === null
                  ? `Eva's computer has no voice for ${languageName(language)} yet. Download one, or Eva downloads ${first.name} the first time she reads ${languageName(language)}. Until then, the browser voice reads it.`
                  : `Eva's computer has no voice for ${languageName(language)} yet. Download one. Until then, the browser voice reads it.`;
          return (
            <VoiceLanguage
              key={language}
              language={language}
              inUse={inUse?.name ?? null}
              warning={warning}
              voiceKeys={options.map((voice) => previewKey("local", voice.id))}
            >
              {options.map((voice) => (
                <VoiceRow
                  key={voice.id}
                  name={voice.name}
                  detail={`${voice.gender === "woman" ? "Woman" : "Man"}, ${megabytes(voice.sizeBytes)}${voice.onDisk ? "" : ", not downloaded"}`}
                  play={
                    <PlayButton
                      engine="local"
                      voiceId={voice.id}
                      voiceName={voice.name}
                      language={language}
                      speed={speed}
                      unavailable={
                        !state.piper
                          ? "Install Piper first."
                          : !voice.onDisk
                            ? "Download this voice first."
                            : typeof Audio === "undefined"
                              ? "This browser cannot play audio."
                              : null
                      }
                    />
                  }
                >
                  <ModelButtons
                    id={voice.id}
                    onDisk={voice.onDisk}
                    inUse={voice.inUse}
                    downloads={rowDownloads}
                    share={download?.id === voice.id ? share : null}
                  />
                </VoiceRow>
              ))}
            </VoiceLanguage>
          );
        })}
      </VoiceList>
      {download !== null && (
        <ProgressBar
          label={`Downloading the voice ${downloading?.name ?? download.id}: ${megabytes(download.receivedBytes)} of ${megabytes(download.totalBytes)}…`}
          share={share}
        />
      )}
      {problem !== null && (
        <div role="status" className="callout warning">
          {problem}
        </div>
      )}
      {note !== null && (
        <div role="status" className={note.ok ? "callout" : "callout warning"}>
          {note.text}
        </div>
      )}
    </>
  );
}
