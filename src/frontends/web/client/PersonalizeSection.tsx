/**
 * The personalize page: this browser's look, navigation, sounds and send keys, read aloud, the person's rules for Eva, the widgets, then the location, the time
 * zone, the language and formats, the rules for chat names, and the message box menu. The text fields wait for Save; the choices of this browser
 * apply at once. Each item of the message box menu saves on its own.
 */
import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";
import { api, ApiError, type EvaStatus } from "./api.ts";
import { AssistantRulesCard } from "./AssistantRulesCard.tsx";
import { ChatSuggestionsCard } from "./ChatSuggestionsCard.tsx";
import { ComposerMenuCard } from "./ComposerMenuCard.tsx";
import { ReadAloudCard } from "./ReadAloudCard.tsx";
import { LocationCard } from "./LocationCard.tsx";
import { WidgetsCard } from "./WidgetsCard.tsx";
import { readAppearance, saveAppearance, type Appearance } from "./appearance.ts";
import { readSendKeys, saveSendKeys, sendKeyHint, sendKeyLabels, sendKeyOrder, type SendKey } from "./send-key.ts";
import { readRepliesWhileTyping, saveRepliesWhileTyping, type RepliesWhileTyping } from "./suggested-replies.ts";
import {
  canVibrate,
  cues,
  playCue,
  readCueLevels,
  readCuePalette,
  saveCueLevels,
  saveCuePalette,
  type Cue,
  type CueLevels,
  type PaletteId,
  type SoundLevel,
  type VibrationLevel,
} from "./cues.ts";
import { palettes } from "./cue-palettes.ts";
import { Icon, type IconName } from "./icons.tsx";
import { useLeaveGuard } from "./UnsavedChangesDialog.tsx";
import { SeedColourPicker } from "./SeedColourPicker.tsx";
import { Card, ChoiceChips, errorText, SelectField, type SettingsContext } from "./SettingsParts.tsx";
import { SaveButton } from "./SaveButton.tsx";
import { restartNote } from "./notes.ts";
import { knownTimeZones, timeZoneChoices } from "./time-zones.ts";
import type { Clock, Units, WeekStart } from "../../../shared/time-format.ts";
import { ChatNamesCard } from "./ChatNamesCard.tsx";
import { chatNamesFormOf, chatNamesFromForm, chatNamesToSend, type ChatNamesForm } from "./chat-names-form.ts";
import type { ChatNameSettings } from "../../../shared/chat-names.ts";
import { displayFormat, setDisplayFormat } from "./display-format.ts";
import { formatChange, formatFormChanged, formatFormOf, type FormatForm } from "./format-form.ts";
import {
  faceFixedReason,
  isFixedEntry,
  maxPhoneEntries,
  moved,
  navChoice,
  onNavChoiceChange,
  rowOrder,
  saveNavChoice,
  toggled,
  type NavForm,
} from "./nav-choice.ts";
import { addressOf, destinations, homeAddress, type NavEntry, type NavEntryId } from "./navigation.ts";

/** The server refuses longer rules, because they go to a model with each new chat. */
const chatNameRulesLength = 4_000;

const themeChoices: readonly { value: Appearance["theme"]; label: string; icon?: IconName }[] = [
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "system", label: "System" },
];

const densityChoices: readonly { value: Appearance["density"]; label: string }[] = [
  { value: "comfortable", label: "Comfortable" },
  { value: "compact", label: "Compact" },
];

const fileNameCutChoices: readonly { value: Appearance["fileNameCut"]; label: string }[] = [
  { value: "start", label: "Start" },
  { value: "middle", label: "Middle" },
  { value: "end", label: "End" },
];

const fileNamesChoices: readonly { value: Appearance["fileNames"]; label: string }[] = [
  { value: "smart", label: "Smart" },
  { value: "real", label: "Real" },
];

/** "" is "not set": Eva keeps her old forms until the person picks one. */
const unitChoices: readonly { value: Units | ""; label: string }[] = [
  { value: "", label: "Not set" },
  { value: "metric", label: "Metric" },
  { value: "imperial", label: "Imperial" },
];

const clockChoices: readonly { value: Clock | ""; label: string }[] = [
  { value: "", label: "Not set" },
  { value: "24h", label: "24-hour" },
  { value: "12h", label: "12-hour" },
];

const weekStartChoices: readonly { value: WeekStart | ""; label: string }[] = [
  { value: "", label: "Not set" },
  { value: "monday", label: "Monday" },
  { value: "tuesday", label: "Tuesday" },
  { value: "wednesday", label: "Wednesday" },
  { value: "thursday", label: "Thursday" },
  { value: "friday", label: "Friday" },
  { value: "saturday", label: "Saturday" },
  { value: "sunday", label: "Sunday" },
];

const filesViewChoices: readonly { value: Appearance["filesView"]; label: string }[] = [
  { value: "columns", label: "Columns" },
  { value: "single", label: "One folder" },
];

export function PersonalizeSection({ context }: { readonly context: SettingsContext }): ReactElement {
  return (
    <>
      <AppearanceCard />
      <NavigationCard />
      <CuesCard />
      <SendKeyCard />
      <SuggestedRepliesCard />
      <ReadAloudCard context={context} />
      {/* A save gives a new list, so the form starts again from it. */}
      <ChatSuggestionsCard key={JSON.stringify(context.settings.config.chatSuggestions)} context={context} />
      <AssistantRulesCard context={context} />
      <ComposerMenuCard context={context} />
      <WidgetsCard context={context} />
      <LocationCard context={context} />
      <PreferencesForm context={context} />
    </>
  );
}

/** The design reference shows it too, so a person sees each token change with the seed and the theme. */
export function AppearanceCard(): ReactElement {
  const [appearance, setAppearance] = useState<Appearance>(readAppearance);
  const change = (next: Partial<Appearance>): void => {
    const merged = { ...appearance, ...next };
    setAppearance(merged);
    saveAppearance(merged);
  };
  return (
    <Card
      item="appearance"
      title="Appearance"
      description="This browser keeps its own colour, Project eyes, theme, density, files view, file names and long file names."
    >
      <div className="field">
        <span className="field-label">Colour</span>
        <span className="field-hint">Pick a colour. Eva builds the whole palette from it.</span>
        <SeedColourPicker seed={appearance.seed} onPick={(seed) => change({ seed })} />
      </div>
      <div className="field">
        <span className="field-label">Project eyes</span>
        <span className="field-hint">
          In a Project chat, Eva's eyes beside each answer take this colour, so you see the mode at a glance.
        </span>
        <SeedColourPicker
          seed={appearance.projectEyes}
          label="Project eyes"
          customLabel="Project eyes, other colour"
          onPick={(projectEyes) => change({ projectEyes })}
        />
      </div>
      <ChoiceChips
        label="Theme"
        value={appearance.theme}
        choices={themeChoices}
        onChange={(theme) => change({ theme })}
      />
      <ChoiceChips
        label="Density"
        value={appearance.density}
        choices={densityChoices}
        onChange={(density) => change({ density })}
      />
      <ChoiceChips
        label="Files view"
        value={appearance.filesView}
        choices={filesViewChoices}
        hint="Columns show each folder of the path side by side. One folder shows only the open folder or file. A phone always shows one."
        onChange={(filesView) => change({ filesView })}
      />
      <ChoiceChips
        label="File names"
        value={appearance.fileNames}
        choices={fileNamesChoices}
        hint="Smart names show each project by its title, and move a date at the start of a name to a pill: “2027-trips.md” shows as “trips” with “2027”. A folder list drops the extension that the type badge shows. The real name shows under the name of the open folder or file."
        onChange={(fileNames) => change({ fileNames })}
      />
      <ChoiceChips
        label="Long file names"
        hint="The Files page shows each name on one line. A name that is too long loses this part: “…board.pdf”, “Annual rep…board.pdf” or “Annual report fo…”."
        value={appearance.fileNameCut}
        choices={fileNameCutChoices}
        onChange={(fileNameCut) => change({ fileNameCut })}
      />
    </Card>
  );
}

const navForms: readonly { form: NavForm; title: string; hint: string }[] = [
  { form: "computer", title: "On a computer", hint: "The rail at the left. Settings always shows at its foot." },
  {
    form: "phone",
    title: "On a phone",
    hint: `The tab bar at the bottom: up to ${String(maxPhoneEntries)} entries beside Eva's face. The gear of the home page opens Settings.`,
  },
];

/**
 * The entries of the main navigation. Each press applies at once, with no Save, as the look does. A press that
 * cannot apply is turned off with `aria-disabled`, so it plays the problem cue and the card says why.
 * The arrows of an entry that is on change its place (#1034). Buttons work on a phone, where a drag is hard.
 */
function NavigationCard(): ReactElement {
  const choice = useSyncExternalStore(onNavChoiceChange, navChoice);
  const [refusal, setRefusal] = useState<{ readonly form: NavForm; readonly reason: string } | null>(null);
  const press = (form: NavForm, id: NavEntryId): void => {
    const result = toggled(choice, form, id);
    if (!result.ok) {
      setRefusal({ form, reason: result.reason });
      return;
    }
    setRefusal(null);
    saveNavChoice(result.choice);
  };
  const move = (form: NavForm, id: NavEntryId, step: -1 | 1): void => {
    const next = moved(choice, form, id, step);
    if (next === null) return;
    setRefusal(null);
    saveNavChoice(next);
  };
  return (
    <Card
      item="navigation"
      title="Navigation"
      description="Choose the pages that the main navigation shows, and their order. Each browser keeps its own choice. A narrow window of a computer uses the phone list."
    >
      <div className="nav-choice-forms">
        {navForms.map(({ form, title, hint }) => (
          <div key={form} className="field" role="group" aria-label={title}>
            <span className="field-label">{title}</span>
            <span className="field-hint">{hint}</span>
            <ul className="nav-choice-list">
              <NavChoiceRow
                icon="eve"
                label="Eva's face"
                address={homeAddress}
                on
                fixed
                blocked
                onPress={() => setRefusal({ form, reason: faceFixedReason })}
              />
              {rowOrder(choice, form)
                .map((id) => destinations.find((destination) => destination.id === id))
                .filter((destination): destination is NavEntry => destination !== undefined)
                .map((destination) => (
                  <NavChoiceRow
                    key={destination.id}
                    icon={destination.icon}
                    label={destination.label}
                    address={addressOf(destination.id)}
                    on={choice[form].includes(destination.id)}
                    fixed={isFixedEntry(form, destination.id)}
                    blocked={!toggled(choice, form, destination.id).ok}
                    onPress={() => press(form, destination.id)}
                    move={{
                      up:
                        moved(choice, form, destination.id, -1) === null ? null : () => move(form, destination.id, -1),
                      down:
                        moved(choice, form, destination.id, 1) === null ? null : () => move(form, destination.id, 1),
                    }}
                  />
                ))}
            </ul>
            {refusal?.form === form && (
              <span className="field-hint nav-choice-refusal" role="status">
                {refusal.reason}
              </span>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

function NavChoiceRow({
  icon,
  label,
  address,
  on,
  fixed,
  blocked,
  onPress,
  move,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly address: string;
  readonly on: boolean;
  readonly fixed: boolean;
  /** A press cannot change it: it is fixed, or the list is full. */
  readonly blocked: boolean;
  readonly onPress: () => void;
  /** Null for a row that never moves, such as Eva's face. A null arrow cannot move that way now. */
  readonly move?: { readonly up: (() => void) | null; readonly down: (() => void) | null };
}): ReactElement {
  // An entry that is off keeps an empty space, so the Open links stay in one column. A fixed entry never moves:
  // it gives the space to its Fixed pill, so its name does not wrap on a phone.
  const movable = move !== undefined && on && !fixed;
  return (
    <li className="nav-choice-entry">
      <Icon name={icon} />
      <span className="nav-choice-name">{label}</span>
      {fixed && <span className="pill">Fixed</span>}
      <a className="nav-choice-open" href={address} aria-label={`Open ${label}`}>
        Open
      </a>
      {!fixed && (
        <span className="nav-choice-move">
          {movable && (
            <>
              <button
                type="button"
                className="icon-button"
                aria-label={`Move ${label} up`}
                disabled={move.up === null}
                onClick={move.up ?? undefined}
              >
                <Icon name="up" />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={`Move ${label} down`}
                disabled={move.down === null}
                onClick={move.down ?? undefined}
              >
                <Icon name="down" />
              </button>
            </>
          )}
        </span>
      )}
      <button
        type="button"
        className="toggle"
        role="switch"
        aria-checked={on}
        aria-disabled={blocked ? "true" : undefined}
        aria-label={label}
        onClick={onPress}
      />
    </li>
  );
}

function PreferencesForm({ context }: { readonly context: SettingsContext }): ReactElement {
  const config = context.settings.config;
  const [timeZone, setTimeZone] = useState(config.timeZone ?? "");
  // A vault that the hub has not migrated still holds these in About me: the status gives the values in use.
  // The baseline becomes the saved values after each save, so the leave guard stops asking.
  const [baseline, setBaseline] = useState<FormatForm>(() =>
    formatFormOf(config, (context.status as Partial<EvaStatus> | null)?.format, displayFormat()),
  );
  const [language, setLanguage] = useState(baseline.language);
  const [units, setUnits] = useState<Units | "">(baseline.units);
  const [clock, setClock] = useState<Clock | "">(baseline.clock);
  const [weekStart, setWeekStart] = useState<WeekStart | "">(baseline.weekStart);
  const form: FormatForm = { language, units, clock, weekStart };
  /** Null until loaded, and when no vault holds the rules. */
  const [chatNameRules, setChatNameRules] = useState<string | null>(null);
  /** Save sends the rules only when they changed, so it never overwrites an edit that Eva made in a chat. */
  const [savedChatNameRules, setSavedChatNameRules] = useState<string | null>(null);
  const [defaultChatNameRules, setDefaultChatNameRules] = useState("");
  /** Null until the rules load: the form needs to know whether names are on in a vault that chose nothing. */
  const [chatNames, setChatNames] = useState<ChatNamesForm | null>(null);
  // The settings as the page opened, so a reload of the settings does not reload the rules.
  const [loadedNames] = useState(config.chatNames);
  const [savedChatNames, setSavedChatNames] = useState<ChatNameSettings | null>(null);
  // While the vault chose nothing, the rules file decides whether names are on. A save of the rules then also
  // saves the switch as shown, so the core does not turn the names on or off behind the page.
  const [vaultChoseNames, setVaultChoseNames] = useState(config.chatNames.enabled !== null);
  const { notify } = context;

  useEffect(() => {
    api
      .chatNameRules()
      .then((loaded) => {
        setChatNameRules(loaded.rules);
        setSavedChatNameRules(loaded.rules);
        setDefaultChatNameRules(loaded.defaultRules);
        const form = chatNamesFormOf(loadedNames, loaded.enabled);
        setChatNames(form);
        setSavedChatNames(chatNamesFromForm(form));
      })
      .catch((error: unknown) => {
        // Without a vault, the page shows no field for the rules.
        if (!(error instanceof ApiError && error.status === 409)) notify(errorText(error));
      });
  }, [notify, loadedNames]);

  const namesToSave = chatNames === null ? null : chatNamesFromForm(chatNames);
  const namesChanged = namesToSave !== null && JSON.stringify(namesToSave) !== JSON.stringify(savedChatNames);

  /** True only when all of it saved: a half save shows no check. */
  const save = async (): Promise<boolean> => {
    const rulesChanged = chatNameRules !== null && chatNameRules !== savedChatNameRules;
    const namesToSend =
      chatNames === null
        ? null
        : chatNamesToSend(chatNames, savedChatNames, { rulesChanged, vaultChose: vaultChoseNames });
    let result: Awaited<ReturnType<typeof api.saveSettings>>;
    try {
      result = await api.saveSettings({
        timeZone: timeZone === "" ? null : timeZone,
        ...formatChange(form),
        ...(namesToSend === null ? {} : { chatNames: namesToSend }),
      });
    } catch (error) {
      notify(errorText(error));
      return false;
    }
    setBaseline(form);
    if (namesToSave !== null && chatNames !== null) {
      setSavedChatNames(namesToSave);
      // The form starts again from what the vault holds now, so an empty field falls back to the saved value.
      setChatNames(chatNamesFormOf(namesToSave, namesToSave.enabled ?? chatNames.enabled));
      if (namesToSend !== null) setVaultChoseNames(true);
    }
    // The rules save after the settings: the switch is then saved before the rules file can turn the names on.
    // They save on their own, so a vault that Eva cannot write still keeps the other settings.
    let rulesProblem = "";
    if (rulesChanged) {
      try {
        const saved = (await api.saveChatNameRules(chatNameRules)).rules;
        setChatNameRules(saved);
        setSavedChatNameRules(saved);
      } catch (error) {
        rulesProblem = ` The rules for chat names were not saved: ${errorText(error)}`;
      }
    }
    notify(
      result.restartNeeded
        ? restartNote(`Saved. Press Restart Eva to use the new settings.${rulesProblem}`)
        : `Saved.${rulesProblem}`,
    );
    context.reloadSettings();
    // The times on the page follow the new clock at once, not at the next status poll.
    void api.status().then(
      (status) => setDisplayFormat((status as Partial<EvaStatus>).format),
      () => undefined,
    );
    return rulesProblem === "";
  };
  useLeaveGuard(
    timeZone !== (config.timeZone ?? "") ||
      formatFormChanged(form, baseline) ||
      (chatNameRules !== null && chatNameRules !== savedChatNameRules) ||
      namesChanged,
    save,
  );

  return (
    <>
      <Card item="time-zone" title="Time zone" description="Schedules and dates use it.">
        <SelectField
          label="Time zone"
          value={timeZone}
          choices={timeZoneChoices(timeZone, knownTimeZones())}
          onChange={setTimeZone}
        />
      </Card>
      <Card
        item="formats"
        title="Language and formats"
        description="Eva answers in this language, and writes measures, times and weeks in these forms. Each new chat uses them."
      >
        <label className="field">
          <span className="field-label">Answer language</span>
          <input value={language} placeholder="English" onChange={(event) => setLanguage(event.target.value)} />
        </label>
        <ChoiceChips label="Units" value={units} choices={unitChoices} onChange={setUnits} />
        <ChoiceChips label="Clock" value={clock} choices={clockChoices} onChange={setClock} />
        <SelectField
          label="First day of the week"
          value={weekStart}
          choices={weekStartChoices}
          onChange={setWeekStart}
        />
      </Card>
      {chatNameRules !== null && chatNames !== null && (
        <ChatNamesCard
          form={chatNames}
          rules={chatNameRules}
          defaultRules={defaultChatNameRules}
          rulesLength={chatNameRulesLength}
          onForm={setChatNames}
          onRules={setChatNameRules}
        />
      )}
      <div className="save-bar">
        <SaveButton className="primary" onSave={save}>
          Save
        </SaveButton>
      </div>
    </>
  );
}

const soundChoices: readonly { value: SoundLevel; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "quiet", label: "Quiet" },
  { value: "normal", label: "Normal" },
  { value: "loud", label: "Loud" },
];

const vibrationChoices: readonly { value: VibrationLevel; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "light", label: "Light" },
  { value: "strong", label: "Strong" },
];

const cueLabels: Record<Cue, string> = {
  tap: "Tap",
  send: "Send",
  answer: "Answer",
  question: "Question",
  saved: "Saved",
  problem: "Problem",
};

const paletteChoices: readonly { value: PaletteId; label: string; icon: IconName }[] = palettes.map((palette) => ({
  value: palette.id,
  label: palette.label,
  icon: palette.icon,
}));

const sendKeyChoices: readonly { value: SendKey; label: string }[] = sendKeyOrder.map((key) => ({
  value: key,
  label: sendKeyLabels[key],
}));

/** The person can choose several keys, or none: then only the send button sends (#1097). */
function SendKeyCard(): ReactElement {
  const [sendKeys, setSendKeys] = useState<readonly SendKey[]>(readSendKeys);
  return (
    <Card
      item="send-key"
      title="Send key"
      description="The keys that send a message in a chat. Choose any number of keys, or none. This browser keeps its own keys."
    >
      <ChoiceChips
        label="Send with"
        multiple
        value={sendKeys}
        choices={sendKeyChoices}
        hint={sendKeyHint(sendKeys)}
        onChange={(next) => {
          setSendKeys(next);
          saveSendKeys(next);
        }}
      />
    </Card>
  );
}

/** A change plays the answer cue at the new levels or style, so the person hears and feels the choice. */
function CuesCard(): ReactElement {
  const [levels, setLevels] = useState<CueLevels>(readCueLevels);
  const [palette, setPalette] = useState<PaletteId>(readCuePalette);
  const change = (next: Partial<CueLevels>): void => {
    const merged = { ...levels, ...next };
    setLevels(merged);
    saveCueLevels(merged);
    playCue("answer", merged);
  };
  const pick = (next: PaletteId): void => {
    setPalette(next);
    saveCuePalette(next);
    playCue("answer");
  };
  return (
    <Card
      item="sounds"
      title="Sounds and vibration"
      description="Eva plays a sound and the phone vibrates when you tap, send and save, and when Eva answers, asks or hits a problem. This browser keeps its own style and levels."
    >
      <ChoiceChips
        label="Style"
        value={palette}
        choices={paletteChoices}
        hint={palettes.find((candidate) => candidate.id === palette)?.sound ?? ""}
        onChange={pick}
      />
      <ChoiceChips label="Sounds" value={levels.sound} choices={soundChoices} onChange={(sound) => change({ sound })} />
      <ChoiceChips
        label="Vibration"
        value={levels.vibration}
        choices={vibrationChoices}
        hint={
          canVibrate()
            ? "A web page cannot set the strength of a vibration, so Strong vibrates longer. Android does not let a web page vibrate while the phone is on silent."
            : "This browser cannot vibrate. Safari on an iPhone or an iPad never lets a web page vibrate."
        }
        onChange={(vibration) => change({ vibration })}
      />
      <div className="field">
        <span className="field-label">Try them</span>
        <div className="button-row">
          {cues.map((cue) => (
            // Each button plays its cue through `data-cue`, as every button of the page does.
            <button key={cue} type="button" className="ghost" data-cue={cue}>
              <Icon name="play" />
              {cueLabels[cue]}
            </button>
          ))}
        </div>
      </div>
    </Card>
  );
}

const repliesWhileTypingChoices: readonly { value: RepliesWhileTyping; label: string }[] = [
  { value: "hide", label: "Hide when you type" },
  { value: "keep", label: "Keep while you type" },
];

/** Kept replies let a person take a reply after they start to type (#1191). */
function SuggestedRepliesCard(): ReactElement {
  const [choice, setChoice] = useState<RepliesWhileTyping>(readRepliesWhileTyping);
  return (
    <Card
      item="suggested-replies"
      title="Suggested replies"
      description="Eva can suggest replies above the message box. Choose if they hide when you start to type. This browser keeps its own choice."
    >
      <ChoiceChips
        label="While you type"
        value={choice}
        choices={repliesWhileTypingChoices}
        hint={
          choice === "keep"
            ? "A tap on a reply replaces your text. Undo brings your text back. Tab takes a reply only in an empty box."
            : "The replies come back when you clear the box."
        }
        onChange={(next) => {
          setChoice(next);
          saveRepliesWhileTyping(next);
        }}
      />
    </Card>
  );
}
