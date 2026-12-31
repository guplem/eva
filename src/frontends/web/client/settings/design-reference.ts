/**
 * The content of the design reference page: the colour and text tokens, the shared components and a map
 * of the layers. A test checks each token, class and folder here against the code, so the page
 * never names a part that is gone.
 */
import type { IconName } from "../ui/icons.tsx";
import type { VisorSize } from "../visor/visor-faces.ts";

export interface ColourToken {
  readonly name: string;
  readonly use: string;
}

export interface ColourGroup {
  readonly title: string;
  readonly tokens: readonly ColourToken[];
}

export const colourGroups: readonly ColourGroup[] = [
  {
    title: "Surfaces",
    tokens: [
      { name: "--bg", use: "Page background" },
      { name: "--bg2", use: "End of the main gradient" },
      { name: "--side", use: "Nav rail, lists and inspector" },
      { name: "--panel", use: "Cards, bubbles, composer and dialogs" },
      { name: "--chip", use: "Chips, inputs and step lines" },
      { name: "--line", use: "Rare dividers" },
    ],
  },
  {
    title: "Text",
    tokens: [
      { name: "--ink", use: "Text" },
      { name: "--muted", use: "Secondary text" },
    ],
  },
  {
    title: "Accent, from the seed colour",
    tokens: [
      { name: "--accent", use: "Main buttons and active states" },
      { name: "--accent-ink", use: "Accent text and icons on a neutral surface" },
      { name: "--on-accent", use: "Text on the accent" },
      { name: "--soft", use: "User bubbles and selected items" },
      { name: "--soft-ink", use: "Text on --soft" },
      { name: "--glow", use: "Glow of the eyes and the main buttons" },
    ],
  },
  {
    title: "EVE",
    tokens: [
      { name: "--eye", use: "EVE's eyes" },
      { name: "--visor", use: "Top of the visor gradient" },
      { name: "--visor2", use: "Bottom of the visor gradient" },
      { name: "--shell", use: "Ring around a large visor" },
    ],
  },
  {
    title: "States, the same for every seed",
    tokens: [
      { name: "--ok", use: "Done" },
      { name: "--ok-bg", use: "Background of a done state" },
      { name: "--warn", use: "Wait, or take care" },
      { name: "--warn-bg", use: "Background of a warning" },
      { name: "--warn-ink", use: "Small text on --warn-bg" },
      { name: "--bad", use: "The person must act" },
      { name: "--bad-bg", use: "Background of a problem" },
    ],
  },
  {
    title: "Code, the same for every seed",
    tokens: [
      { name: "--syntax-comment", use: "Comments, and the marks of code in Markdown" },
      { name: "--syntax-string", use: "Strings" },
      { name: "--syntax-number", use: "Numbers" },
      { name: "--syntax-keyword", use: "Keywords" },
      { name: "--syntax-key", use: "Keys and attributes" },
      { name: "--syntax-tag", use: "Tags" },
    ],
  },
];

export interface TypeStyle {
  /** A font token, such as `--mono`, or a size token, such as `--text-sm`. */
  readonly name: string;
  readonly use: string;
}

/** The two fonts, then the sizes from the largest. A rule takes its font and size from these. */
export const typeStyles: readonly TypeStyle[] = [
  { name: "--font", use: "Every text of the interface, Quicksand" },
  { name: "--mono", use: "Code, paths, commands and codes, IBM Plex Mono" },
  { name: "--text-xl", use: "Page titles" },
  { name: "--text-lg", use: "Card titles" },
  { name: "--text-md", use: "Section titles in a card, commands and large buttons" },
  { name: "--text-sm", use: "Notes, notices and progress text" },
  { name: "--text-xs", use: "Hints and small labels" },
];

export type ComponentId =
  | "buttons"
  | "card"
  | "pills"
  | "status-icons"
  | "callouts"
  | "fields"
  | "segmented"
  | "choice-chips"
  | "mode-chips"
  | "command-line"
  | "guide-steps"
  | "section-card"
  | "progress"
  | "button-spinner"
  | "tooltip"
  | "context-menu"
  | "toasts"
  | "skeletons"
  | "visor"
  | "icons";

export interface ComponentSample {
  readonly id: ComponentId;
  readonly title: string;
  /** The classes to use, in the order a person adds them. */
  readonly classes: readonly string[];
  /** The React part that draws it, when one exists. */
  readonly part?: string;
  readonly use: string;
}

export const componentSamples: readonly ComponentSample[] = [
  {
    id: "buttons",
    title: "Buttons",
    classes: ["primary", "soft", "outline", "ghost", "danger", "large", "small"],
    use: "A pill. Give a view one primary button at most.",
  },
  {
    id: "card",
    title: "Card",
    classes: ["card", "card-header", "card-description", "card-body"],
    part: "Card",
    use: "A titled block on a panel. Settings uses one per setting.",
  },
  {
    id: "pills",
    title: "Status pills",
    classes: ["pill", "dot", "done", "ok", "warn", "failed", "live", "idle"],
    part: "StatusPill",
    use: "A short word for a state. The dot gives the state a shape.",
  },
  {
    id: "status-icons",
    title: "Status marks",
    classes: ["status-icon", "large"],
    part: "StatusIcon",
    use: "A round mark for a setup step: done, needs you, failed or optional.",
  },
  {
    id: "callouts",
    title: "Callouts",
    classes: ["callout", "success", "warning", "danger"],
    use: "A note inside a card.",
  },
  {
    id: "fields",
    title: "Fields",
    classes: ["field", "field-label", "field-hint", "inline-form", "button-row"],
    use: "A label, a hint and an input. An inline form puts its buttons on the same row.",
  },
  {
    id: "segmented",
    title: "Segmented control",
    classes: ["segmented", "segmented-pill"],
    part: "Segmented",
    use: "One choice of a few, such as the theme, the model or a list filter. A pill slides to the choice. ChoiceChips shows it in a form.",
  },
  {
    id: "choice-chips",
    title: "Choice chips",
    classes: ["choice-chips", "choice-chip"],
    part: "ChoiceChips",
    use: "Any number of choices of a few, such as the send keys. A tick marks each choice.",
  },
  {
    id: "mode-chips",
    title: "Mode chips",
    classes: ["mode-chip", "soft"],
    use: "A small label, such as a chat's mode or engine.",
  },
  {
    id: "command-line",
    title: "Command line",
    classes: ["command-line"],
    part: "CommandLine",
    use: "A command to type, with a Copy button.",
  },
  {
    id: "guide-steps",
    title: "Guide steps",
    classes: ["guide-steps"],
    part: "Steps",
    use: "Numbered steps for a setup guide, in plain words.",
  },
  {
    id: "section-card",
    title: "Link card",
    classes: ["section-card", "section-icon", "chevron"],
    use: "A big button that opens a page, as on the Settings home.",
  },
  {
    id: "progress",
    title: "Progress bar",
    classes: ["progress", "progress-track", "running", "progress-fill"],
    part: "ProgressBar",
    use: "A wait inside a card, with its sentence. A known share fills the bar and shows the percentage. An unknown share runs lines across it.",
  },
  {
    id: "button-spinner",
    title: "Button spinner",
    classes: ["button-spinner", "running", "button-spinner-track", "button-spinner-arc"],
    part: "ButtonSpinner",
    use: "A button that waits, such as an Update button, before its label. A known share fills the ring. An unknown share turns an arc. Show a progress bar below the button too.",
  },
  {
    id: "tooltip",
    title: "Tooltip",
    classes: ["tooltip"],
    part: "TooltipLayer",
    use: "A short hint over an element. Give the element a data-tooltip attribute, never a title. A pointer that rests on it, or the keyboard focus, shows it.",
  },
  {
    id: "context-menu",
    title: "Context menu",
    classes: ["menu", "context-menu"],
    part: "useContextMenu",
    use: "The quick actions of an item, on a right click or a long press. Give it only to an item with actions, so text keeps the browser's menu. In HTML text, `only` gives it to some parts, such as the vault links of an answer. The More actions button shows the same MenuList.",
  },
  {
    id: "toasts",
    title: "Toasts",
    classes: ["toast", "toast-actions", "toast-close", "toast-timer"],
    part: "Toast",
    use: "A short message at the bottom of the screen, such as the result of an action. The ring around the close button empties, and then the toast closes. A pointer on the toast stops the ring. Press a button to show one.",
  },
  {
    id: "skeletons",
    title: "Skeletons",
    classes: ["skeleton", "skeleton-line", "skeleton-text", "skeleton-ghost"],
    part: "FactsSkeleton, ListSkeleton, CardsSkeleton, SettingsSkeleton, AppSkeleton",
    use: "A wait for content that fills a large area, such as a chat or a list. The grey shapes copy the content to come.",
  },
  {
    id: "visor",
    title: "EVE's visor",
    classes: ["mk", "s", "l", "xl"],
    part: "Visor",
    use: "EVE's face. Each state of Eva has one expression. The white shell ring marks a large visor that stands alone on a page.",
  },
  {
    id: "icons",
    title: "Icons",
    classes: ["icon"],
    part: "Icon",
    use: "Eva's own line icons, in the colour of the text. Take each one from client/ui/icons.tsx, for the use that it shows.",
  },
];

export interface VisorSizeUse {
  readonly size: VisorSize;
  /** Large visors stand alone, so a white ring lifts them off the page. Small ones sit in a line of text. */
  readonly shell: boolean;
  readonly use: string;
}

export const visorSizes: readonly VisorSizeUse[] = [
  { size: 28, shell: false, use: "Next to a message or a dialog title" },
  { size: 36, shell: false, use: "Nav rail, a card or a notice" },
  { size: 56, shell: true, use: "The one-line greeting of the day panel" },
  { size: 76, shell: true, use: "An empty page or a page-wide notice" },
  { size: 128, shell: true, use: "Login and the new chat greeting" },
];

/** What each icon means, so one icon keeps one meaning on every page. */
export const iconUses: Readonly<Record<IconName, string>> = {
  chat: "A chat, assistant mode",
  folder: "The vault, a folder",
  briefcase: "A project, Project mode",
  clock: "A time, Eva's work, or a Thing that waits",
  gear: "Settings",
  plus: "Add, new chat",
  search: "Search",
  send: "Send a message",
  clip: "Attach a file",
  camera: "Take a photo to attach",
  image: "A photo or a video from the gallery",
  check: "Done, setup",
  x: "Close, remove, or a deleted Thing",
  file: "A file, a note",
  pen: "Edit, rename",
  term: "A terminal, an engine",
  fork: "Fork a chat",
  branch: "A git branch",
  sync: "Vault sync",
  more: "More actions",
  menu: "Open the menu",
  back: "Go back, open (flipped)",
  bolt: "Developer tools",
  shield: "Permissions, security",
  phone: "A phone, remote access",
  laptop: "A computer, a device",
  alert: "A problem",
  "wifi-off": "No connection",
  ban: "A Thing that is blocked",
  download: "Updates, download",
  copy: "Copy",
  sun: "Light theme",
  moon: "Dark theme",
  bell: "Notifications",
  globe: "Connections, the web",
  key: "A token, a login",
  calendar: "A day, a date",
  down: "Open a list, or move an entry down",
  up: "Move an entry up",
  restart: "Restart Eva, or a Thing that comes back",
  palette: "Personalize, colours",
  trash: "Delete for good",
  info: "More information",
  book: "The guide",
  help: "Help: the part of the guide that explains this place",
  lock: "Private, locked",
  eye: "Show a secret",
  external: "Opens another site",
  link: "The notes that link to the open file",
  forward: "Goes on: opens another page of Eva, such as a new chat",
  play: "Run now, or play the reading aloud",
  stop: "Stop a turn",
  pause: "Pause the reading aloud, or a Thing of Eva that is off",
  speaker: "Read an answer aloud",
  user: "The person, an account",
  home: "Home page",
  chart: "Statistics",
  tiles: "Arrange the widgets of the home page",
  move: "A widget box that you drag to another place",
  resize: "The corner handle that changes the size of a widget box",
  mic: "Record a voice note",
  panel: "Hide or show the chat details",
  expand: "Make the file preview large",
  shrink: "Make the file preview small again",
  wrap: "Wrap the long lines of a file",
  formatted: "Show the formatted view of a file",
  form: "Show the form of a Thing",
  code: "Show the raw source of a file",
  star: "A favorite file or folder: filled when it is one",
  bookmark: "Save a page of a chat, so it stays after 7 days",
  pin: "Pin a page of a chat beside the chat, or unpin it",
  command: "Open the text actions and saved prompts of the message box",
  wand: "The text actions, which change the typed text",
  clipboard: "The saved prompts",
  todo: "The Things page, things to do",
  archive: "Archive a chat, the archived chats",
  case: "The Cases Life page, a case and its steps",
  people: "The People Life page",
  box: "The Inventory Life page, something that the person has or uses",
  paw: "The Pets Life page",
  timeline: "The Periods Life page, a span of time such as a job",
  bubbles: "The Coin sound palette",
  orbit: "The Orbit sound palette",
  panes: "The Fluent sound palette",
  kalimba: "The Kalimba sound palette",
  halo: "The Halo sound palette",
  aurora: "The Aurora sound palette",
  gem: "The Crystal sound palette",
  pulse: "The Pulse sound palette",
  cube: "The Blocks sound palette",
  eve: "The EVE sound palette",
};

export interface ArchitectureLayer {
  readonly title: string;
  /** From the repository root. */
  readonly path: string;
  readonly role: string;
}

/** From the top, where a person types, to the bottom, which every layer uses. */
export const architectureLayers: readonly ArchitectureLayer[] = [
  {
    title: "Front ends",
    path: "src/frontends",
    role: "The terminal, Telegram and this web page, with its API. They send messages and show events.",
  },
  {
    title: "Core",
    path: "src/core",
    role: "Sessions, modes, projects, vault sync, Eva's work, settings and updates.",
  },
  {
    title: "Engines",
    path: "src/engines",
    role: "One adapter per harness, Claude Code and pi. An adapter runs a turn and sends back events.",
  },
  {
    title: "Shared",
    path: "src/shared",
    role: "Types, errors and seams, such as the process runner. Every layer uses it.",
  },
  {
    title: "Wiring",
    path: "src/main.ts",
    role: "Builds each part and connects them. It holds no logic.",
  },
];

/** The path of one message, from the person to the harness and back. */
export const messageFlow: readonly string[] = [
  "You type in a front end",
  "The core finds the session and its mode",
  "The engine runs a turn in Claude Code or pi",
  "Events come back, redacted and in order",
  "Each front end shows them",
];
