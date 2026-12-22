/**
 * /projects: the project search, with a button under each project that opens a chat in it. The
 * chat gets a topic of its own, as a chat that /chats continues.
 */
import type { Eva } from "../../core/eva.ts";
import { parseProjectQuery } from "../../core/projects/project-catalog.ts";
import { projectStatusFilters } from "../../shared/project-statuses.ts";
import type { TelegramChats } from "./telegram-chats.ts";
import { buttonsPerMessage } from "./telegram-files.ts";
import type { TelegramSender } from "./telegram-sender.ts";
import { fitProjects } from "./telegram-texts.ts";

/** The lists that Eva keeps for their buttons. An older list answers that it is old. */
const keptLists = 20;
/** The words after `status:` that the search knows. */
const statusWords: readonly string[] = [...projectStatusFilters, "any"];

export interface TelegramProjectsOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  readonly chats: TelegramChats;
}

export class TelegramProjects {
  private readonly options: TelegramProjectsOptions;
  /**
   * The project ids of each sent list, by list id. Telegram takes at most 64 bytes of button
   * data, and a project id can be longer, so a button names a list and a place in it.
   */
  private readonly lists: Map<string, readonly string[]>;
  private nextListId: number;
  /** The buttons whose chat opens now, as `<listId>:<index>`. */
  private readonly pressing: Set<string>;

  constructor(options: TelegramProjectsOptions) {
    this.options = options;
    this.lists = new Map();
    this.nextListId = 0;
    this.pressing = new Set();
  }

  async list(chatId: number, topicId: number | null, words: string): Promise<void> {
    const { eva, sender } = this.options;
    // An unknown status would only search for the word "status:…" and find nothing.
    const unknown = words
      .split(/\s+/)
      .map((word) => word.toLowerCase())
      .find((word) => word.startsWith("status:") && !statusWords.includes(word.slice(7)));
    if (unknown !== undefined) {
      const names = statusWords.map((status) => `status:${status}`);
      await sender.send(
        chatId,
        topicId,
        `There is no status “${unknown.slice(7)}”. Use ${names.slice(0, -1).join(", ")} or ${names.at(-1) ?? ""}.`,
      );
      return;
    }
    const projects = eva.projects.list(parseProjectQuery(words));
    const { text, shown } = fitProjects(projects);
    const buttons = projects.slice(0, Math.min(shown, buttonsPerMessage));
    if (buttons.length === 0) {
      await sender.send(chatId, topicId, text);
      return;
    }
    const listId = (this.nextListId++).toString(36);
    this.lists.set(
      listId,
      buttons.map((project) => project.id),
    );
    for (const old of [...this.lists.keys()].slice(0, -keptLists)) this.lists.delete(old);
    await sender.send(chatId, topicId, text, {
      inline_keyboard: buttons.map((project, index) => [
        { text: project.title, callback_data: `j:${listId}:${String(index)}` },
      ]),
    });
  }

  /** A project's button: a new chat in the project, in a topic, or in the main chat without topics. */
  async press(chatId: number, topicId: number | null, listId: string, index: string): Promise<void> {
    const { eva, sender, chats } = this.options;
    const projectId = this.lists.get(listId)?.[Number(index)];
    if (projectId === undefined) {
      await sender.send(chatId, topicId, "This list is old. Send /projects again.");
      return;
    }
    // A second tap while the first one opens the chat would open a second chat.
    const button = `${listId}:${index}`;
    if (this.pressing.has(button)) return;
    this.pressing.add(button);
    try {
      const title = eva.projects.list().find((project) => project.id === projectId)?.title ?? projectId;
      await sender.send(chatId, topicId, `Opening a chat in ${title}…`);
      // A project that works in clones may need a new clone first, which takes a while.
      const session = await eva.projectWork.createSession({ projectId, source: "telegram" });
      // Its topic takes the chat's title: the project's name says more than "New chat". The chat can still get a name later.
      if (!session.titleByHand) eva.sessions.renameAutomatically(session.id, title);
      await chats.continueChat(chatId, topicId, session.id);
    } finally {
      this.pressing.delete(button);
    }
  }
}
