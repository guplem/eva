/**
 * The read aloud settings (#1252). The vault holds the engine, the speed, the scope, the automatic reading and the
 * languages, so every device reads the same way. Each browser keeps its own voice for each language, and Eva's
 * computer keeps its Piper voices (#1253).
 */
import { Fragment, useEffect, useState, type ReactElement } from "react";
import { downloadShare } from "../../cli/client.ts";
import { api, type SpeechVoicesState } from "./api.ts";
import { ButtonSpinner, FactsSkeleton, ProgressBar } from "./Loading.tsx";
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
} from "../../../shared/read-aloud.ts";
import { Icon } from "./icons.tsx";
import { canReadAloud, readSample, stopReading, useBrowserVoices } from "./ReadAloud.tsx";
import { setReadAloudSettings } from "./read-aloud-settings.ts";
import { languagesToRead } from "./read-aloud-text.ts";
import { readChosenVoices, saveChosenVoice, voicesOf, type ChosenVoices } from "./read-aloud-voices.ts";
import { Card, ChoiceChips, SelectField, errorText, type SettingsContext } from "./SettingsParts.tsx";

const scopeLabels: Readonly<Record<ReadAloudScope, string>> = {
  last: "The last message",
  turn: "Every message of the turn",
};

const autoReadLabels: Readonly<Record<AutoRead, string>> = {
  never: "Never",
  voiceNote: "After a voice note",
  always: "Always",
};

/** A first text to try each voice. The person can change it. */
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

const engineLabels: Readonly<Record<ReadAloudEngine, string>> = {
  browser: "This device",
  local: "Eva's computer",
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
  // the card again at each save and lose the sample text, so the card takes the saved settings when they change.
  const saved = JSON.stringify(context.settings.config.readAloud);
  useEffect(() => {
    setSettings(readAloudFrom(JSON.parse(saved)));
  }, [saved]);
  const change = (next: Partial<ReadAloudSettings>): void => {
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
      description="Eva reads her answers with the voice of this device, or with a voice on her computer. A bar at the bottom of the answer shows the place, and you drag it to move. Your vault keeps these settings for every device."
    >
      {!canReadAloud() && settings.engine === "browser" && (
        <p className="callout" role="status">
          This browser cannot read aloud.
        </p>
      )}
      <ChoiceChips
        label="Voice"
        value={settings.engine}
        choices={engineChoices}
        hint={
          settings.engine === "browser"
            ? "The voice of each device. Its quality changes from device to device."
            : "The same voice on every device. Eva makes the audio on her computer, and a part with no voice there reads with the voice of this device."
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
      {settings.engine === "local" && <LocalVoices languages={languages} />}
      {(canReadAloud() || settings.engine === "local") && (
        <VoicesAndSample languages={languages} speed={settings.speed} browserVoices={settings.engine === "browser"} />
      )}
    </Card>
  );
}

function megabytes(bytes: number): string {
  return `${String(Math.round(bytes / 1_000_000))} MB`;
}

type SpeechVoiceView = SpeechVoicesState["voices"][number];

function speechVoiceDone(state: SpeechVoicesState, id: string): Note {
  if (state.problem !== null) return { ok: false, text: state.problem };
  const voice = state.voices.find((one) => one.id === id);
  return { ok: true, text: `Eva now reads ${languageName(voice?.language ?? "")} with ${voice?.name ?? id}.` };
}

/** Piper and its voices on Eva's computer (#1253): an install, then one voice for each language to read. */
function LocalVoices({ languages }: { readonly languages: readonly string[] }): ReactElement {
  const downloads = useModelDownloads<SpeechVoicesState, string>({
    read: api.speechVoices,
    choose: api.chooseSpeechVoice,
    remove: api.deleteSpeechVoice,
    done: speechVoiceDone,
  });
  const { state, note, problem } = downloads;
  const [installing, setInstalling] = useState(false);
  const [installNote, setInstallNote] = useState<Note | null>(null);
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
  const download = state.download;
  const downloading = state.voices.find((voice) => voice.id === download?.id);
  const share = download === null ? null : downloadShare(download);
  // Only the languages that Eva reads: the Languages choice above adds one.
  const shown = [...new Set(languages.map(baseLanguage))];
  if (!state.supported)
    return (
      <div role="status" className="callout warning">
        Piper, the program that reads aloud, has no build for Eva's computer. Eva reads with the voice of this device.
      </div>
    );
  return (
    <>
      {!state.piper && (
        <>
          <div className="callout warning">
            Eva's computer needs Piper, the program that reads aloud. It takes about 25 MB.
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
      <dl className="facts">
        {shown.map((language) => (
          <Fragment key={language}>
            {state.voices
              .filter((voice) => voice.language === language)
              .map((voice: SpeechVoiceView) => (
                <Fragment key={voice.id}>
                  <dt>{`${languageName(language)}: ${voice.name}`}</dt>
                  <dd className="fact-with-action">
                    {voice.onDisk ? megabytes(voice.sizeBytes) : `${megabytes(voice.sizeBytes)}, not downloaded`}
                    <ModelButtons
                      id={voice.id}
                      onDisk={voice.onDisk}
                      inUse={voice.inUse}
                      downloads={downloads}
                      share={share}
                    />
                  </dd>
                </Fragment>
              ))}
          </Fragment>
        ))}
      </dl>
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

/** The voice of each language in this browser, and a text to try the voices. */
function VoicesAndSample({
  languages,
  speed,
  browserVoices,
}: {
  readonly languages: readonly string[];
  readonly speed: number;
  /** False when Eva's computer reads: the browser's voices then only read a part that her computer cannot. */
  readonly browserVoices: boolean;
}): ReactElement {
  const voices = useBrowserVoices();
  // The voice test must not go on after the person leaves Settings.
  useEffect(() => stopReading, []);
  const [chosen, setChosen] = useState<ChosenVoices>(readChosenVoices);
  const [sample, setSample] = useState(
    () => sampleTexts[baseLanguage(languages[0] ?? "en")] ?? sampleTexts["en"] ?? "",
  );
  return (
    <>
      {(browserVoices ? languages : []).map((language) => {
        const options = voicesOf(voices, language);
        return (
          <SelectField
            key={language}
            label={`Voice for ${languageName(language)}`}
            value={chosen[baseLanguage(language)] ?? ""}
            choices={[
              { value: "", label: "The best voice of this browser" },
              ...options.map((voice) => ({
                value: voice.id,
                label: voice.local ? voice.name : `${voice.name} (online)`,
              })),
            ]}
            hint={
              options.length === 0
                ? "This browser has no voice for this language."
                : "This browser keeps its own voice."
            }
            onChange={(id) => {
              saveChosenVoice(baseLanguage(language), id === "" ? null : id);
              setChosen(readChosenVoices());
            }}
          />
        );
      })}
      <label className="field">
        <span className="field-label">Try the voice</span>
        <textarea value={sample} onChange={(event) => setSample(event.target.value)} />
        <span className="field-hint">Eva finds the language of the text, and reads it with its voice.</span>
      </label>
      <div className="button-row">
        <button type="button" disabled={sample.trim() === ""} onClick={() => readSample(sample, languages, speed)}>
          <Icon name="play" />
          Play
        </button>
        <button type="button" className="ghost" onClick={stopReading}>
          <Icon name="stop" />
          Stop
        </button>
      </div>
    </>
  );
}
