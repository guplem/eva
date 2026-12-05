/**
 * The read aloud settings (#1252). The vault holds the speed, the scope, the automatic reading and the languages, so
 * every device reads the same way. Each browser keeps its own voice for each language.
 */
import { useEffect, useState, type ReactElement } from "react";
import {
  autoReadChoices,
  baseLanguage,
  readAloudFrom,
  readAloudLanguages,
  readAloudScopes,
  readAloudSpeeds,
  type AutoRead,
  type ReadAloudScope,
  type ReadAloudSettings,
} from "../../../shared/read-aloud.ts";
import { Icon } from "./icons.tsx";
import { canReadAloud, readSample, stopReading, useBrowserVoices } from "./ReadAloud.tsx";
import { setReadAloudSettings } from "./read-aloud-settings.ts";
import { languagesToRead } from "./read-aloud-text.ts";
import { readChosenVoices, saveChosenVoice, voicesOf, type ChosenVoices } from "./read-aloud-voices.ts";
import { Card, ChoiceChips, SelectField, type SettingsContext } from "./SettingsParts.tsx";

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
      description="Eva reads her answers with the voice of this browser. A bar at the bottom of the answer shows the place, and you drag it to move. Your vault keeps these settings for every device."
    >
      {!canReadAloud() && (
        <p className="callout" role="status">
          This browser cannot read aloud.
        </p>
      )}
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
      {canReadAloud() && <VoicesAndSample languages={languages} speed={settings.speed} />}
    </Card>
  );
}

/** The voice of each language in this browser, and a text to try them. */
function VoicesAndSample({
  languages,
  speed,
}: {
  readonly languages: readonly string[];
  readonly speed: number;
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
      {languages.map((language) => {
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
