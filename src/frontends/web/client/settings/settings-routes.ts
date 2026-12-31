/**
 * The map of the Settings pages: each section, its address and the entries that the search finds.
 * Pure, so a test covers the addresses and the search without a browser.
 */
import type { ProgressStep } from "../api/api.ts";
import { decodedPart } from "../text/decoded-part.ts";

export type SectionId =
  | "setup"
  | "engines"
  | "vault"
  | "connections"
  | "trust"
  | "access"
  | "devices"
  | "personalize"
  | "updates"
  | "guide"
  | "developer";

export interface SettingsSection {
  readonly id: SectionId;
  readonly title: string;
  /** One line under the title on the home page. */
  readonly summary: string;
  /** The setup steps that this section finishes. Their states color the section on the home page. */
  readonly steps: readonly ProgressStep["key"][];
}

export const settingsSections: readonly SettingsSection[] = [
  { id: "setup", title: "Setup", summary: "See what is done, and finish each step.", steps: [] },
  {
    id: "engines",
    title: "AI engines",
    summary: "Claude Code and pi: logins, models and tests.",
    steps: ["engine"],
  },
  {
    id: "vault",
    title: "Vault and sync",
    summary: "Your notes, their repository, the sync and the project folders.",
    steps: ["vault"],
  },
  {
    id: "connections",
    title: "Connections",
    summary: "GitHub, Telegram and Google.",
    steps: ["github", "telegram", "google"],
  },
  {
    id: "trust",
    title: "Trusted repositories",
    summary: "The GitHub accounts and repositories whose hooks may run.",
    steps: [],
  },
  {
    id: "access",
    title: "Access",
    summary: "Phone access with Tailscale, and the accounts that may use it.",
    steps: ["remoteAccess"],
  },
  {
    id: "devices",
    title: "Devices",
    summary: "The computers that run Eva, the hub, the browsers and their notifications.",
    steps: ["device"],
  },
  {
    id: "personalize",
    title: "Personalize",
    summary: "Theme, navigation, sounds, send key, Eva's rules, location, time zone and chat names.",
    steps: [],
  },
  {
    id: "updates",
    title: "Updates",
    summary: "The versions of Eva and her tools, the updates, and a restart.",
    steps: [],
  },
  {
    id: "guide",
    title: "Guide",
    summary: "How Eva works, how to install her, and every command and setting.",
    steps: [],
  },
  {
    id: "developer",
    title: "Development",
    summary: "Report a problem, and see the design parts.",
    steps: [],
  },
];

/** The item of the Development section that opens the design reference page instead of a card. */
export const designReferenceItem = "design";

/**
 * A place in Settings. In the Setup section, `item` is a step key and opens that step's page.
 * In another section, `item` is the id of a card, and the page scrolls to it.
 */
export interface SettingsRoute {
  readonly section: SectionId | null;
  readonly item: string | null;
}

export const settingsHome: SettingsRoute = { section: null, item: null };

const prefix = "#/settings";

export function isSettingsHash(hash: string): boolean {
  return hash === prefix || hash.startsWith(`${prefix}/`);
}

/** The cards that left the Access page (#925), so an old link, such as in a Telegram message, still reaches them. */
const movedCards: ReadonlyMap<string, SectionId> = new Map([
  ["devices", "devices"],
  ["machine", "devices"],
  ["notifications", "devices"],
  ["location", "personalize"],
]);

/** An unknown section opens the home page, so an old link never shows an empty page. */
export function parseSettingsHash(hash: string): SettingsRoute {
  if (!isSettingsHash(hash)) return settingsHome;
  const [section, ...parts] = hash.slice(prefix.length + 1).split("/");
  const known = settingsSections.find((each) => each.id === section);
  if (known === undefined) return settingsHome;
  // A guide item has two parts, a doc and a heading. Another section reads only the first part, as before.
  const decoded = (known.id === "guide" ? parts : parts.slice(0, 1)).map(decodedPart);
  const item = decoded.includes(null) ? "" : decoded.join("/");
  if (item === "") return { section: known.id, item: null };
  const moved = known.id === "access" ? movedCards.get(item) : undefined;
  return { section: moved ?? known.id, item };
}

/**
 * True when a move between two addresses keeps the same Settings page open, such as a link
 * to a card on it. Each form on the page then keeps its typed values.
 */
export function sameSettingsPage(from: string, to: string): boolean {
  const first = parseSettingsHash(from);
  const second = parseSettingsHash(to);
  if (!isSettingsHash(from) || !isSettingsHash(to) || first.section === null) return false;
  if (first.section !== second.section) return false;
  // A heading of a doc is on the doc's page.
  if (first.section === "guide") return first.item !== null && first.item.split("/")[0] === second.item?.split("/")[0];
  // A setup step and the design reference are pages of their own, not cards.
  return first.section === "setup" || first.section === "developer" ? first.item === second.item : true;
}

export function settingsHash(route: SettingsRoute): string {
  if (route.section === null) return prefix;
  return route.item === null
    ? `${prefix}/${route.section}`
    : `${prefix}/${route.section}/${route.item.split("/").map(encodeURIComponent).join("/")}`;
}

/** The page one level up: a step or a card goes to its section, and a section goes home. */
export function parentRoute(route: SettingsRoute): SettingsRoute {
  if (route.item !== null) return { section: route.section, item: null };
  return settingsHome;
}

export interface SearchEntry {
  /** The card's id in the page, or the setup step's key. */
  readonly item: string;
  readonly section: SectionId;
  readonly title: string;
  /** Other words that a person may type to find it. */
  readonly words: string;
}

export const searchEntries: readonly SearchEntry[] = [
  { item: "engine", section: "setup", title: "Set up an AI engine", words: "step login token claude pi" },
  { item: "vault", section: "setup", title: "Set up your vault", words: "step notes folder" },
  { item: "remoteAccess", section: "setup", title: "Set up phone access", words: "step tailscale mobile" },
  { item: "device", section: "setup", title: "Allow your devices", words: "step phone code login" },
  { item: "github", section: "setup", title: "Connect GitHub", words: "step login browser token git code" },
  { item: "telegram", section: "setup", title: "Connect Telegram", words: "step bot chat" },
  { item: "google", section: "setup", title: "Connect Google", words: "step calendar drive gmail mail" },
  {
    item: "default-engine",
    section: "engines",
    title: "New chats",
    words:
      "default claude pi model smart balanced fast opus sonnet haiku effort reasoning assistant project permissions mode auto bypass",
  },
  {
    item: "permissions",
    section: "engines",
    title: "What Eva may do",
    words: "permissions advanced allow ask deny block rules approval auto bypass safety",
  },
  {
    item: "outward-actions",
    section: "engines",
    title: "Actions that reach other people",
    words:
      "outward allow ask deny push git github email drive share calendar invitation curl data work things approval",
  },
  {
    item: "answer-timeouts",
    section: "engines",
    title: "Time to answer",
    words: "timeout time limit wait expire question permission approval minutes",
  },
  { item: "claude-code", section: "engines", title: "Claude Code", words: "token login setup-token" },
  {
    item: "claude-provider",
    section: "engines",
    title: "Claude Code with another provider",
    words: "deepseek openrouter provider api key anthropic compatible base url model smart balanced fast",
  },
  {
    item: "pi",
    section: "engines",
    title: "pi",
    words: "model smart balanced fast tier openai gpt chatgpt copilot openrouter provider login api key",
  },
  { item: "vault-folder", section: "vault", title: "Vault folder and repository", words: "notes remote git test" },
  { item: "vault-sync", section: "vault", title: "Vault sync", words: "fetch pull push conflict interval save" },
  {
    item: "life-places",
    section: "vault",
    title: "Where your notes live",
    words: "about me cases periods people inventory pets folder move path life",
  },
  { item: "project-folders", section: "vault", title: "Project folders", words: "roots projects extra" },
  {
    item: "encrypted-files",
    section: "vault",
    title: "Encrypted files",
    words: "secrets password key encrypt decrypt lock unlock env pem patterns",
  },
  {
    item: "vault-structure",
    section: "vault",
    title: "Vault structure",
    words: "upgrade update version folders life new structure",
  },
  {
    item: "template-alignment",
    section: "vault",
    title: "Template alignment",
    words: "text actions saved prompts update template version merge",
  },
  {
    item: "github",
    section: "connections",
    title: "GitHub login",
    words: "git login browser token private repository https code",
  },
  {
    item: "commit-identity",
    section: "connections",
    title: "Commit name and email",
    words: "git author signature user",
  },
  { item: "telegram", section: "connections", title: "Telegram bot", words: "token botfather pairing chat" },
  {
    item: "google",
    section: "connections",
    title: "Google",
    words: "calendar drive contacts tasks gmail mail oauth client",
  },
  {
    item: "own-account",
    section: "trust",
    title: "Your GitHub account",
    words: "trust hooks login own repositories",
  },
  {
    item: "trusted-owners",
    section: "trust",
    title: "Trusted repository owners",
    words: "trust hooks settings mcp github accounts organizations allowlist",
  },
  {
    item: "trust-answers",
    section: "trust",
    title: "Saved trust answers",
    words: "trust hooks ask again allow deny forget repositories",
  },
  { item: "remote-access", section: "access", title: "Phone access", words: "tailscale address qr phone url" },
  {
    item: "machine",
    section: "devices",
    title: "Computers",
    words: "hub satellite machine this machine telegram work version",
  },
  { item: "devices", section: "devices", title: "Browsers", words: "log out this browser remove lost phone" },
  {
    item: "notifications",
    section: "devices",
    title: "Notifications on this device",
    words: "push alerts notify phone closed telegram answers replies work approvals background",
  },
  { item: "accounts", section: "access", title: "Allowed Tailscale accounts", words: "identities device login" },
  {
    item: "appearance",
    section: "personalize",
    title: "Appearance",
    words:
      "theme dark light colour color seed project eyes mode violet files view columns folder finder explorer long file names cut ellipsis truncate smart real project title date",
  },
  {
    item: "navigation",
    section: "personalize",
    title: "Navigation",
    words:
      "main menu rail tab bar tabs entries buttons pages hide show computer phone life cases people inventory items objects pets periods",
  },
  {
    item: "send-key",
    section: "personalize",
    title: "Send key",
    words: "keyboard enter ctrl control cmd command shift new line newline return send message box chat shortcut",
  },
  {
    item: "suggested-replies",
    section: "personalize",
    title: "Suggested replies",
    words: "suggestions chips reply replies answers type typing hide keep tab message box chat",
  },
  {
    item: "read-aloud",
    section: "personalize",
    title: "Read aloud",
    words:
      "read aloud speak speech voice voices listen audio speed language languages text to speech tts engine piper computer local download",
  },
  {
    item: "chat-suggestions",
    section: "personalize",
    title: "Chat suggestions",
    words: "new chat empty home page prompts messages ideas quick tap fill add edit remove reset",
  },
  {
    item: "assistant-rules",
    section: "personalize",
    title: "Eva's rules",
    words: "system prompt personality instructions behaviour behavior assistant.md restore default",
  },
  {
    item: "sounds",
    section: "personalize",
    title: "Sounds and vibration",
    words:
      "sound audio volume mute quiet loud effects chirp style palette coin orbit fluent kalimba halo aurora crystal pulse blocks eve haptic haptics vibrate vibration buzz phone",
  },
  { item: "location", section: "personalize", title: "Your location", words: "weather place gps telegram live home" },
  { item: "time-zone", section: "personalize", title: "Time zone", words: "clock work things" },
  {
    item: "formats",
    section: "personalize",
    title: "Language and formats",
    words: "answer language units metric imperial clock 12h 24h am pm week start monday sunday",
  },
  {
    item: "chat-names",
    section: "personalize",
    title: "Chat names",
    words: "rules title rename automatic model fast every turns sample share first earlier names lock",
  },
  {
    item: "widgets",
    section: "personalize",
    title: "Widgets",
    words: "home page grid calendar habits cases weather add approve permissions repository turn on off",
  },
  {
    item: "widget-layout",
    section: "personalize",
    title: "Widget layout",
    words:
      "widgets home page grid place position order move drag edit resize size width height columns rows preview computer phone tabs gap reset",
  },
  {
    item: "widget-updates",
    section: "personalize",
    title: "Widget updates",
    words: "widget update new version check interval minutes hours own project install approve refuse",
  },
  {
    item: "composer-menu",
    section: "personalize",
    title: "Message box menu",
    words: "text actions polish saved prompts summary star",
  },
  {
    item: "versions",
    section: "updates",
    title: "Versions",
    words:
      "version eva claude code pi git bun tools installed update engine latest voice notes audio microphone ffmpeg whisper",
  },
  {
    item: "voice-model",
    section: "updates",
    title: "Voice model",
    words:
      "voice notes whisper speech transcription audio microphone accuracy speed download delete base small large turbo",
  },
  {
    item: "eva-updates",
    section: "updates",
    title: "Eva updates",
    words: "version release install automatic changelog notes",
  },
  { item: "restart", section: "updates", title: "Restart Eva", words: "reload stop start" },
  { item: "report-problem", section: "developer", title: "Report a problem", words: "bug issue github idea feedback" },
  {
    item: designReferenceItem,
    section: "developer",
    title: "Design reference",
    words: "colours colors palette components theme architecture",
  },
];

/** Where a setting lives: the vault goes to every machine, and the browser keeps its own. */
export type SettingHome = "vault" | "machine" | "browser";

export interface SettingPlace {
  readonly title: string;
  readonly home: SettingHome;
  /** The dotted config keys. A secret, such as a token, has none: it lives in `secrets.json`. */
  readonly keys: readonly string[];
  /** The card that changes it, or null when no page does yet. */
  readonly link: { readonly section: SectionId; readonly item: string } | null;
}

/** A card with parts in two homes, such as Claude Code's model and token, has a row for each part. */
export const settingPlaces: readonly SettingPlace[] = [
  { title: "Time zone", home: "vault", keys: ["timeZone"], link: { section: "personalize", item: "time-zone" } },
  {
    title: "Language and formats",
    home: "vault",
    keys: ["language", "units", "clock", "weekStart"],
    link: { section: "personalize", item: "formats" },
  },
  {
    title: "Chat suggestions",
    home: "vault",
    keys: ["chatSuggestions"],
    link: { section: "personalize", item: "chat-suggestions" },
  },
  {
    title: "Places of the About me note and the Life kinds",
    home: "vault",
    keys: ["lifePlaces"],
    link: { section: "vault", item: "life-places" },
  },
  {
    title: "Vault sync timing",
    home: "vault",
    keys: ["sync.sweepSeconds", "sync.pullIntervalMinutes"],
    link: { section: "vault", item: "vault-sync" },
  },
  { title: "Eva updates", home: "vault", keys: ["updates"], link: { section: "updates", item: "eva-updates" } },
  {
    title: "Engine for new chats",
    home: "vault",
    keys: ["engines.default"],
    link: { section: "engines", item: "default-engine" },
  },
  {
    title: "Model and effort for Assistant chats",
    home: "vault",
    keys: ["engines.defaultModel", "engines.defaultEffort"],
    link: { section: "engines", item: "default-engine" },
  },
  {
    title: "Model and effort for Project chats",
    home: "vault",
    keys: ["engines.projectDefaultModel", "engines.projectDefaultEffort"],
    link: { section: "engines", item: "default-engine" },
  },
  {
    title: "Claude Code permission mode",
    home: "machine",
    keys: ["engines.claudeCode.permissionMode"],
    link: { section: "engines", item: "default-engine" },
  },
  {
    title: "Actions that reach other people",
    home: "vault",
    keys: ["outwardActions"],
    link: { section: "engines", item: "outward-actions" },
  },
  {
    title: "Time to answer",
    home: "vault",
    keys: ["answerTimeouts"],
    link: { section: "engines", item: "answer-timeouts" },
  },
  { title: "pi models", home: "vault", keys: ["engines.pi.models"], link: { section: "engines", item: "pi" } },
  { title: "Google account", home: "vault", keys: ["google.email"], link: { section: "connections", item: "google" } },
  { title: "Eva's rules", home: "vault", keys: [], link: { section: "personalize", item: "assistant-rules" } },
  { title: "Chat names", home: "vault", keys: ["chatNames"], link: { section: "personalize", item: "chat-names" } },
  {
    title: "Classic Telegram messages",
    home: "vault",
    keys: ["telegram.classicMessages"],
    link: { section: "connections", item: "telegram" },
  },
  {
    title: "Message box menu",
    home: "vault",
    keys: [],
    link: { section: "personalize", item: "composer-menu" },
  },
  {
    title: "Widgets and their inputs",
    home: "vault",
    keys: [],
    link: { section: "personalize", item: "widgets" },
  },
  {
    title: "Widget layout",
    home: "vault",
    keys: [],
    link: { section: "personalize", item: "widget-layout" },
  },
  { title: "Widget permissions", home: "machine", keys: [], link: { section: "personalize", item: "widgets" } },
  {
    title: "Widget update checks",
    home: "vault",
    keys: ["widgets.checkIntervalMinutes"],
    link: { section: "personalize", item: "widget-updates" },
  },
  { title: "The hub machine", home: "vault", keys: [], link: { section: "devices", item: "machine" } },
  { title: "Eva's work interval", home: "vault", keys: ["evaWork.intervalMinutes"], link: null },
  { title: "Voice note language", home: "vault", keys: ["voice.language"], link: null },
  { title: "Read aloud", home: "vault", keys: ["readAloud"], link: { section: "personalize", item: "read-aloud" } },
  {
    title: "Voice model",
    home: "machine",
    keys: ["voice.modelPath"],
    link: { section: "updates", item: "voice-model" },
  },
  {
    title: "Read aloud voices of Eva's computer",
    home: "machine",
    keys: ["speech.voices"],
    link: { section: "personalize", item: "read-aloud" },
  },
  { title: "Claude Code login", home: "machine", keys: [], link: { section: "engines", item: "claude-code" } },
  { title: "pi login", home: "machine", keys: [], link: { section: "engines", item: "pi" } },
  { title: "GitHub login", home: "machine", keys: [], link: { section: "connections", item: "github" } },
  {
    title: "Commit name and email",
    home: "machine",
    keys: ["git.name", "git.email"],
    link: { section: "connections", item: "commit-identity" },
  },
  {
    title: "Telegram bot",
    home: "machine",
    keys: ["telegram.allowedChatId", "telegram.allowedUserId", "telegram.setupDismissed"],
    link: { section: "connections", item: "telegram" },
  },
  {
    title: "Google access",
    home: "machine",
    keys: ["google.access", "google.services"],
    link: { section: "connections", item: "google" },
  },
  { title: "Vault folder", home: "machine", keys: ["vaultPath"], link: { section: "vault", item: "vault-folder" } },
  {
    title: "Project folders",
    home: "machine",
    keys: ["projectRoots"],
    link: { section: "vault", item: "project-folders" },
  },
  {
    title: "Phone access",
    home: "machine",
    keys: ["remoteAccess.hostNames", "remoteAccess.tailscaleServe"],
    link: { section: "access", item: "remote-access" },
  },
  {
    title: "This machine's name",
    home: "machine",
    keys: ["machineName"],
    link: { section: "devices", item: "machine" },
  },
  { title: "Browsers", home: "machine", keys: [], link: { section: "devices", item: "devices" } },
  {
    title: "Allowed Tailscale accounts",
    home: "machine",
    keys: ["remoteAccess.allowedTailscaleIdentities"],
    link: { section: "access", item: "accounts" },
  },
  {
    title: "Trusted repository owners",
    home: "machine",
    keys: ["trust.trustedRepositoryOwners"],
    link: { section: "trust", item: "trusted-owners" },
  },
  { title: "Saved trust answers", home: "machine", keys: [], link: { section: "trust", item: "trust-answers" } },
  { title: "Appearance", home: "browser", keys: [], link: { section: "personalize", item: "appearance" } },
  { title: "Sounds and vibration", home: "browser", keys: [], link: { section: "personalize", item: "sounds" } },
  { title: "Navigation", home: "browser", keys: [], link: { section: "personalize", item: "navigation" } },
  { title: "Send key", home: "browser", keys: [], link: { section: "personalize", item: "send-key" } },
  { title: "Read aloud voices", home: "browser", keys: [], link: { section: "personalize", item: "read-aloud" } },
  {
    title: "Suggested replies",
    home: "browser",
    keys: [],
    link: { section: "personalize", item: "suggested-replies" },
  },
];

/** Every typed word must appear in the entry's title, its words or its section's title. */
export function searchSettings(query: string): SearchEntry[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) return [];
  return searchEntries.filter((entry) => {
    const section = settingsSections.find((each) => each.id === entry.section)?.title ?? "";
    const text = `${entry.title} ${entry.words} ${section}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** The element id of a card, so a search result and a step link can scroll to it. */
export function cardId(item: string): string {
  return `setting-${item}`;
}
