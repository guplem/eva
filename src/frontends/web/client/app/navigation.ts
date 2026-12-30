/**
 * The destinations of the nav rail and the tab bar, and their addresses. Each destination
 * has an address, so the back button and a reload work.
 */
import { currentLifeKindName } from "../../../../shared/life-kinds.ts";
import { decodedPart } from "../text/decoded-part.ts";
import type { IconName } from "../ui/icons.tsx";

/** The name of the page of Eva's work, which also names it in the navigation (#1417). */
export const evaWorkTitle = "Eva's work";

export const destinations = [
  { id: "chats", label: "Chats", icon: "chat" },
  { id: "projects", label: "Projects", icon: "briefcase" },
  { id: "files", label: "Files", icon: "folder" },
  // Every Thing of the person, with the search and the filters of the original app (#1440).
  { id: "things", label: "Things", icon: "todo" },
  { id: "eva-work", label: evaWorkTitle, icon: "clock" },
  // The Life pages: one for each kind of entity in the vault's `Life/` folder (#911).
  { id: "cases", label: "Cases", icon: "case" },
  { id: "people", label: "People", icon: "people" },
  { id: "inventory", label: "Inventory", icon: "box" },
  { id: "pets", label: "Pets", icon: "paw" },
  { id: "periods", label: "Periods", icon: "timeline" },
  { id: "settings", label: "Settings", icon: "gear" },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];

/** A destination with a button in the main navigation. */
export type NavEntry = (typeof destinations)[number];

export type NavEntryId = NavEntry["id"];

/**
 * The old names of renamed pages, as an old address, a link in an old alert or a stored menu choice holds them. The
 * schedules became Eva's work (#1417). The Life kinds keep their own list (#940).
 */
const renamedPages: ReadonlyMap<string, string> = new Map([["schedules", "eva-work"]]);

/** The current name of a page for a name that may be old, or the name as it is. */
export function currentPageName(name: string): string {
  return renamedPages.get(name) ?? currentLifeKindName(name);
}

/**
 * The notification center has an address but no button in the main navigation. The bell of the
 * home page opens it (#761). Telegram and web push link to it.
 */
export const notificationCenter = "notifications";

/**
 * The home page has an address but no button in the main navigation: Eva's face opens it (#761). It is a page of its
 * own, apart from the New chat page of Chats (#1037).
 */
export const homePage = "home";

export type Destination = NavEntryId | typeof notificationCenter | typeof homePage;

/** A badge of the main navigation. The visible part is only the number: the hidden words say what it counts. */
export interface NavBadge {
  readonly count: number;
  readonly words: string;
  /** `warn`: something waits for the person. `news`: something new to read. */
  readonly tone: "warn" | "news";
}

/**
 * The badges of the main navigation. A waiting approval wins on Chats, as in the chat list: it
 * stops a turn. Then the unread chats show, on Chats and on Projects (#614).
 */
export function navBadges(input: {
  readonly approvals: number;
  readonly setupMissing: number;
  readonly unreadChats: number;
  readonly unreadProjectChats: number;
}): Partial<Record<Destination, NavBadge>> {
  const unread = (count: number): string => (count === 1 ? "unread chat" : "unread chats");
  const badges: Partial<Record<Destination, NavBadge>> = {};
  if (input.approvals > 0) {
    const waits = input.approvals === 1 ? "approval waits" : "approvals wait";
    const also = input.unreadChats > 0 ? `, ${String(input.unreadChats)} ${unread(input.unreadChats)}` : "";
    badges.chats = { count: input.approvals, words: waits + also, tone: "warn" };
  } else if (input.unreadChats > 0) {
    badges.chats = { count: input.unreadChats, words: unread(input.unreadChats), tone: "news" };
  }
  if (input.unreadProjectChats > 0) {
    badges.projects = { count: input.unreadProjectChats, words: unread(input.unreadProjectChats), tone: "news" };
  }
  if (input.setupMissing > 0) badges.settings = { count: input.setupMissing, words: "to set up", tone: "warn" };
  return badges;
}

export function addressOf(destination: Destination): string {
  return `#/${destination}`;
}

/** The chat that the address names, as `#/chat/<id>`: Telegram links to a chat this way. */
export function linkedChatIdOf(hash: string): string | null {
  const match = /^#\/chat\/([^/]+)$/.exec(hash);
  return match?.[1] === undefined ? null : decodedPart(match[1]);
}

/**
 * The destination that the address opens. A chat link gives null: the mode of its chat decides.
 * A Settings section, such as `#/settings/remote-access`, opens Settings. Any other address opens Chats.
 */
export function destinationOf(hash: string): Destination | null {
  if (linkedChatIdOf(hash) !== null) return null;
  const found = /^#\/([^/]+)(\/|$)/.exec(hash)?.[1];
  const name = found === undefined ? undefined : currentPageName(found);
  if (name === notificationCenter) return notificationCenter;
  if (name === homePage) return homePage;
  return destinations.find((destination) => destination.id === name)?.id ?? "chats";
}

/**
 * What a tap on Chats does while Chats is open. A phone hides the chat list, so the tap shows it.
 * A computer always shows the list, so the tap opens a new chat.
 */
export function chatsTapAgain(isPhone: boolean): "show-list" | "new-chat" {
  return isPhone ? "show-list" : "new-chat";
}

/** The New chat page of Chats, as `#/chats/new`. A chat id is a UUID, so it is never "new". */
export const newChatPageId = "new";

/** The open chat of Chats, as `#/chats/<id>`. Null for `#/chats`: the newest chat opens. */
export function assistantChatIdOf(hash: string): string | null {
  const match = /^#\/chats\/([^/]+)$/.exec(hash);
  return match?.[1] === undefined ? null : decodedPart(match[1]);
}

export function assistantChatAddressOf(chatId: string | null): string {
  return chatId === null ? addressOf("chats") : `${addressOf("chats")}/${encodeURIComponent(chatId)}`;
}

/** The home page that the visor opens, with Eva's greeting and her widgets (#761). */
export const homeAddress = addressOf(homePage);

/**
 * The button of the main navigation that shows as the current page. The home page belongs to the
 * visor. The notification center has no button.
 */
export function currentNavButton(
  current: Destination,
  shown: readonly NavEntryId[] = destinations.map((destination) => destination.id),
): NavEntryId | "visor" | null {
  if (current === notificationCenter) return null;
  if (current === homePage) return "visor";
  // A page that the person hid from the navigation still opens from a link, with no button to mark.
  return shown.includes(current) ? current : null;
}

/** A page of Projects. Each page has an address, so Back goes from a chat to its project, then to the list. */
export type ProjectRoute =
  | { readonly kind: "list" }
  /** The statistics of the projects, on their own page, so a phone shows them too (#878). */
  | { readonly kind: "stats" }
  | { readonly kind: "project" | "details" | "setup"; readonly projectId: string }
  | { readonly kind: "chat"; readonly projectId: string; readonly chatId: string };

/** Any address that names no page of Projects opens the list. */
export function projectRouteOf(hash: string): ProjectRoute {
  // A project id starts with its year, so no project has the id "stats".
  if (hash === `${addressOf("projects")}/stats`) return { kind: "stats" };
  const match = /^#\/projects\/([^/]+)(?:\/(details|setup|chat\/([^/]+)))?$/.exec(hash);
  const projectId = match?.[1];
  if (match === null || projectId === undefined) return { kind: "list" };
  const id = decodedPart(projectId);
  if (id === null) return { kind: "list" };
  const chatId = match[3] === undefined ? null : decodedPart(match[3]);
  if (chatId !== null) return { kind: "chat", projectId: id, chatId };
  if (match[2] === "details" || match[2] === "setup") return { kind: match[2], projectId: id };
  return { kind: "project", projectId: id };
}

export function projectAddressOf(route: ProjectRoute): string {
  if (route.kind === "list") return addressOf("projects");
  if (route.kind === "stats") return `${addressOf("projects")}/stats`;
  const project = `${addressOf("projects")}/${encodeURIComponent(route.projectId)}`;
  if (route.kind === "project") return project;
  if (route.kind === "chat") return `${project}/chat/${encodeURIComponent(route.chatId)}`;
  return `${project}/${route.kind}`;
}

/**
 * The open Thing of Eva's work, as `#/eva-work/<id>`, or null for the list. A Thing that came from a schedule keeps
 * its id, so an old `#/schedules/<id>` and its edit page `#/schedules/<id>/edit` open the same Thing (#1417).
 */
export function evaWorkThingOf(hash: string): string | null {
  const match = /^#\/(?:eva-work\/([^/]+)|schedules\/([^/]+)(?:\/edit)?)$/.exec(hash);
  const reference = match?.[1] ?? match?.[2];
  return reference === undefined ? null : decodedPart(reference);
}

/** The address of a Thing of Eva's work by its id or its path, or of the list for null. */
export function evaWorkAddressOf(reference: string | null): string {
  return reference === null ? addressOf("eva-work") : `${addressOf("eva-work")}/${encodeURIComponent(reference)}`;
}

/**
 * What names a Thing of Eva's work in its address: its id, or its path while its file holds no id. The core then gives
 * the id `path:<path>` for the moment, and the first change of the Thing stores a real one.
 */
export function evaWorkReferenceOf(thing: { readonly id: string; readonly path: string }): string {
  return thing.id.startsWith("path:") ? thing.path : thing.id;
}

/** The page of a chat: in Chats for an Assistant chat, or in its project for a Project chat. */
export function chatAddressOf(chat: { readonly id: string; readonly projectId: string | null }): string {
  if (chat.projectId === null) return assistantChatAddressOf(chat.id);
  return projectAddressOf({ kind: "chat", projectId: chat.projectId, chatId: chat.id });
}

/**
 * The folder that the address of the Things page names, as `#/things/<folder>`, or null for the page as the person
 * left it. The Things card of a project opens the page so, with only its Things (#1440).
 */
export function thingsPlaceOf(hash: string): string | null {
  const match = /^#\/things\/([^/]+)$/.exec(hash);
  // A broken address, such as a cut link, opens the page as the person left it.
  return match?.[1] === undefined ? null : decodedPart(match[1]);
}

export function thingsAddressOf(folder: string | null): string {
  return folder === null ? addressOf("things") : `${addressOf("things")}/${encodeURIComponent(folder)}`;
}
