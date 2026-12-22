/**
 * The activation form of a widget (#691): a control for each input of its manifest, and the list
 * of what the person approves. The core checks each value again: this only guides the person.
 */
import type { WidgetInput, WidgetManifest } from "../../../../core/widgets/widget-contract.ts";
import { evaDataInputTypes, type WidgetSize } from "../../../../core/widgets/widget-kinds.ts";
import type { WidgetInputValue } from "../../../../core/widgets/widget-list.ts";
import type { DefaultPlace } from "../../../../core/widgets/widget-defaults.ts";
import { defaultPath, isClosedPlace, isPlainName } from "../../../../core/widgets/widget-places.ts";
import { defaultPrompt, filledPrompt, type PromptPlace } from "../../../../core/widgets/widget-prompt.ts";
import type { IconName } from "../ui/icons.tsx";
import { minuteChoices } from "../ui/minute-choices.ts";

export type FormValues = Readonly<Record<string, WidgetInputValue | undefined>>;

/** The inputs that the form shows: an input of Eva's data, such as the location, is a permission, not a value. */
export function formInputs(manifest: WidgetManifest): WidgetInput[] {
  return manifest.inputs.filter((input) => !evaDataInputTypes.has(input.type));
}

/**
 * The value of each input: the one in the vault, or else the manifest's default. A folder or a
 * file is never filled with its default: the person taps "Use the default folder" (#984).
 */
export function initialValues(
  manifest: WidgetManifest,
  current: FormValues,
): Record<string, WidgetInputValue | undefined> {
  const values: Record<string, WidgetInputValue | undefined> = {};
  for (const input of formInputs(manifest)) {
    const isPlace = input.type === "folder" || input.type === "file";
    const value = ownValue(current, input.id) ?? (isPlace ? undefined : input.default);
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") values[input.id] = value;
  }
  return values;
}

function isEmpty(value: WidgetInputValue | undefined): boolean {
  return value === undefined || (typeof value === "string" && value.trim() === "");
}

/** The labels of the required inputs with no value yet. A form with any of them cannot approve. */
export function missingInputs(manifest: WidgetManifest, values: FormValues): string[] {
  return formInputs(manifest)
    .filter((input) => input.required && isEmpty(ownValue(values, input.id)))
    .map((input) => input.label);
}

/** The values to send: each input with a value. */
export function sentValues(manifest: WidgetManifest, values: FormValues): Record<string, WidgetInputValue> {
  const sent: Record<string, WidgetInputValue> = {};
  for (const input of formInputs(manifest)) {
    const value = ownValue(values, input.id);
    if (value !== undefined && !isEmpty(value)) sent[input.id] = typeof value === "string" ? value.trim() : value;
  }
  return sent;
}

export interface PermissionLine {
  readonly icon: IconName;
  readonly text: string;
  readonly why: string;
}

/** What the person approves, in words, each with its reason: the places, Eva's data, the asks and the hosts. */
export function permissionLines(manifest: WidgetManifest, values: FormValues): PermissionLine[] {
  const places = manifest.inputs.flatMap((input): PermissionLine[] => {
    if (input.type !== "folder" && input.type !== "file") return [];
    const value = ownValue(values, input.id);
    if (typeof value !== "string" || value.trim() === "") return [];
    const verb = input.access === "write" ? "Reads and writes" : "Reads";
    const what = input.type === "folder" ? "the folder" : "the file";
    return [
      { icon: input.type === "folder" ? "folder" : "file", text: `${verb} ${what} ${value.trim()}`, why: input.why },
    ];
  });
  const evaData = manifest.inputs.flatMap((input): PermissionLine[] => {
    if (input.type === "eva-location") return [{ icon: "globe", text: "Reads your last location", why: input.why }];
    if (input.type === "eva-google-calendar") {
      // A write can invite other people to an event (#974): the person must know it before they approve.
      const text =
        input.access === "write"
          ? "Reads and changes your Google Calendar, and sends invitations to other people"
          : "Reads your Google Calendar";
      return [{ icon: "calendar", text, why: input.why }];
    }
    if (input.type === "eva-cases") return [{ icon: "case", text: "Reads your open cases", why: input.why }];
    if (input.type === "eva-task-app")
      return [{ icon: "check", text: "Reads your old task app, which Eva no longer has", why: input.why }];
    if (input.type === "eva-google-tasks") {
      const text = input.access === "write" ? "Reads and changes your Google Tasks" : "Reads your Google Tasks";
      return [{ icon: "check", text, why: input.why }];
    }
    return [];
  });
  const asks = (manifest.asks ?? []).map((ask): PermissionLine =>
    ask.type === "chat"
      ? { icon: "chat", text: "Writes a text in your message box, for you to send", why: ask.why }
      : { icon: "link", text: "Opens a page of Eva for a place of your vault", why: ask.why },
  );
  const hosts = manifest.hosts.map((host): PermissionLine => ({
    icon: "external",
    text: `Calls ${host.url}`,
    why: host.why,
  }));
  return [...places, ...evaData, ...asks, ...hosts];
}

/**
 * The line that Eva adds to her prompt for this widget (#692), as the person approves it: the
 * manifest's line with the form's values, or the default line of a widget with data. The core
 * builds the real line from the approved record.
 */
export function promptLine(manifest: WidgetManifest, values: FormValues): string | null {
  const sent = sentValues(manifest, values);
  if (manifest.prompt !== undefined) return filledPrompt(manifest.prompt, sent);
  const places = manifest.inputs.flatMap((input): PromptPlace[] => {
    const value = ownValue(sent, input.id);
    if ((input.type !== "folder" && input.type !== "file") || typeof value !== "string") return [];
    // The hub writes a DATA_FORMAT.md for an input with a schema, in its folder.
    const folder = input.type === "folder" ? value : value.includes("/") ? value.slice(0, value.lastIndexOf("/")) : "";
    return [{ path: value, formatFolder: input.schema === undefined || folder === "" ? null : folder }];
  });
  return defaultPrompt(manifest.name, places);
}

export interface DefaultChoice {
  readonly action: "use" | "create";
  readonly path: string;
  readonly label: string;
  readonly tooltip: string;
}

/**
 * The button of the default place of a folder or a file input (#984), by what the vault holds
 * there. Eva creates a missing default folder, never a file. Null: no button.
 */
export function defaultChoice(input: WidgetInput, place: DefaultPlace | undefined): DefaultChoice | null {
  const path = defaultPath(input);
  if (path === null) return null;
  const what = input.type === "folder" ? "folder" : "file";
  if (place === what)
    return { action: "use", path, label: `Use the default ${what}`, tooltip: `Picks the ${what} ${path}` };
  if (place === "missing" && what === "folder")
    return {
      action: "create",
      path,
      label: "Create the default folder",
      tooltip: `Creates the folder ${path} in your vault and picks it`,
    };
  return null;
}

/** True for an entry of the vault picker that a widget may reach, by its path from the vault root. */
export function isPickable(path: string): boolean {
  const segments = path.split("/");
  return segments.every(isPlainName) && !isClosedPlace(segments);
}

/** The value of a key of the record itself: an input id such as `constructor` must not read `Object.prototype`. */
export function ownValue<Value>(record: Readonly<Record<string, Value>>, key: string): Value | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** The minutes of the update check choices (#693). The core refuses less than 5. */
const checkMinutes: readonly number[] = [5, 15, 30, 60, 120, 360, 720, 1440];

/** The choices of "Check my widgets every". A value set by hand, such as 45, shows too. */
export function checkChoices(current: number): { value: string; label: string }[] {
  return minuteChoices(checkMinutes, current);
}

/** The note after "Check for updates". A failed check comes first: the person must know it. */
export function updateCheckNote(waiting: number, failed = 0): string {
  const waits =
    waiting === 0 ? null : waiting === 1 ? "An update waits for you." : `${String(waiting)} updates wait for you.`;
  if (failed > 0)
    return [`Eva could not check ${failed === 1 ? "1 widget" : `${String(failed)} widgets`}. The list says why.`, waits]
      .filter((part) => part !== null)
      .join(" ");
  return waits ?? "Each widget is up to date, or its update installed.";
}

const sizeWords: Readonly<Record<WidgetSize, string>> = {
  small: "Small",
  medium: "Medium",
  large: "Large",
  tall: "Tall",
  xlarge: "Extra large",
  header: "Header",
};

/** The size of a widget in the list, in the words of the guide, not the name of the contract. */
export function sizeLabel(size: WidgetSize): string {
  return `Size: ${sizeWords[size]}`;
}
