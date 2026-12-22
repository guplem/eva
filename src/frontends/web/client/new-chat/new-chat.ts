/**
 * The words of an empty chat: EVE's greeting, and the message suggestions.
 */
import { maxChatSuggestions } from "../../../../shared/chat-suggestions.ts";
import type { ChatBlocker } from "../api/api.ts";
import type { NavVisorState } from "../visor/nav-visor.ts";
import { settingsHash } from "../settings/settings-routes.ts";
import { textAfterTyped } from "../widgets/widget-asks.ts";
import type { SpecialDay, SpecialDayId } from "../visor/special-days.ts";
import { stateFaces, type Face } from "../visor/visor-faces.ts";

/** The greeting for an hour of the person's day, from 0 to 23. */
export function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning.";
  if (hour >= 12 && hour < 18) return "Good afternoon.";
  return "Good evening.";
}

/** What the greeting shows: EVE's face, the festive eyes of a special day, the title and the line under it. */
export interface GreetingView {
  readonly face: Face;
  readonly festive: SpecialDayId | null;
  readonly title: string;
  readonly line: string;
  /** The page that a tap on the line opens. Null: the line is plain text. */
  readonly link: NavVisorState["link"];
}

/**
 * The greeting of an empty chat. A state of Eva, such as work on a chat, shows the same face as the
 * nav visor and says it in the line (#1178). It comes before a special day, as on the nav visor.
 */
export function greetingView(
  hour: number,
  day: SpecialDay | null,
  status: Pick<NavVisorState, "face" | "line" | "link"> | undefined,
): GreetingView {
  if (status !== undefined && status.line !== null) {
    return { face: status.face, festive: null, title: greeting(hour), line: status.line, link: status.link };
  }
  return {
    face: stateFaces.greeting,
    festive: day?.id ?? null,
    title: day?.greeting ?? greeting(hour),
    line: day?.line ?? "How can I help today?",
    link: null,
  };
}

/**
 * The message suggestions of an empty chat (#1231): practical requests that a person sends often. A tap puts one in
 * the message box, and the person edits the list in Settings. Some tell Eva something, not only ask her (#1402).
 */
export const defaultChatSuggestions: readonly string[] = [
  "What should I do now?",
  "What do I have today?",
  "Let me tell you about something that happened",
  // The trailing space puts the cursor where the person types the note. A saved list loses it: Eva trims each text.
  "Note this down: ",
  "What's pending?",
];

/** The suggestions to show: the saved list, or the defaults when the person never saved one. */
export function suggestions(saved: readonly string[] | null): readonly string[] {
  return (saved ?? defaultChatSuggestions).slice(0, maxChatSuggestions);
}

/** The list to save: each text trimmed, and no empty text. */
export function cleanSuggestions(texts: readonly string[]): readonly string[] {
  return texts.map((text) => text.trim()).filter((text) => text !== "");
}

/** The words and the link of a chat that cannot answer until a setup step is done. */
export interface SetupBlock {
  readonly sentence: string;
  /** The main button, which opens the step. */
  readonly action: string;
  /** The line under the locked message box. */
  readonly composerLine: string;
  readonly address: string;
}

const blocks: Readonly<
  Record<ChatBlocker, { readonly sentence: string; readonly action: string; readonly address: string }>
> = {
  engine: {
    sentence: "Eva needs an AI engine before she can answer.",
    action: "Set up an AI engine",
    address: settingsHash({ section: "setup", item: "engine" }),
  },
  vault: {
    sentence: "Eva needs your vault before she can answer.",
    action: "Set up your vault",
    address: settingsHash({ section: "setup", item: "vault" }),
  },
  // The engine reads a login at start, so a login saved since then waits for a restart.
  restart: {
    sentence: "Eva needs a restart before she can use the new login.",
    action: "Restart Eva",
    address: settingsHash({ section: "updates", item: "restart" }),
  },
};

export function setupBlock(blocker: ChatBlocker): SetupBlock {
  const block = blocks[blocker];
  return { ...block, composerLine: `${block.action} to send a message.` };
}

/** The kind of answer that a fact question takes. */
export type FactAnswer = "date" | "text";

/**
 * A special suggestion that asks the person for a fact that Eva still needs. A tap opens a small
 * form, and the answer goes to Eva in a message, so Eva saves it with her `about-me` skill.
 */
export interface FactQuestion {
  readonly title: string;
  readonly detail: string;
  readonly answer: FactAnswer;
  /** The label of the form's field. */
  readonly label: string;
  /** The message to Eva, with the person's answer in it. */
  readonly message: (answer: string) => string;
}

const factQuestions: Readonly<Record<"birthDate" | "region", FactQuestion>> = {
  birthDate: {
    title: "Hey Eva! I was born on…",
    detail: "Tell Eva your birthday",
    answer: "date",
    label: "Your birthday",
    message: (answer) =>
      `Hey Eva, I was born on ${answer}. Save it as my birthDate in my About me note with the about-me skill.`,
  },
  region: {
    title: "Hey Eva! I live in…",
    detail: "Tell Eva where you live",
    answer: "text",
    label: "Your city and country",
    message: (answer) =>
      `Hey Eva, I live in ${answer}. Save my home place with its region in my About me note with the about-me skill.`,
  },
};

/** The question for the most useful fact that Eva still needs, or null when she has them all. */
export function factQuestion(missing: readonly string[]): FactQuestion | null {
  const first = missing.find((key): key is "birthDate" | "region" => key === "birthDate" || key === "region");
  return first === undefined ? null : factQuestions[first];
}

/**
 * The text of the message box after a tap on a suggestion: the typed text, then the suggestion in its own paragraph.
 * With nothing stored yet, the box shows the summary that a new chat may start with (issue 522), so it keeps it.
 */
export function filledText(stored: string | undefined, summary: string | null, suggestion: string): string {
  return textAfterTyped(stored ?? summary ?? "", suggestion);
}
