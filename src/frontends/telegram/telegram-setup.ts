/**
 * The bot sets itself up from code at each start, so a new bot needs no step in @BotFather: topics
 * in the private chat, the texts that a stranger sees, and the command menu. Each step only logs
 * a refusal, and the bot works as before without it.
 */
import type { Logger } from "../../shared/logger.ts";
import type { TelegramSender } from "./telegram-sender.ts";
import type { BotState } from "./telegram-state.ts";

/** What `getMe` gives (`BotFullInfo`). An older Bot API leaves out the topic fields. */
export interface BotInfo {
  readonly id: number;
  readonly username?: string;
  readonly has_topics_enabled?: boolean;
}

/** The text in an empty chat with the bot, before Start: true for a stranger too. 512 characters at most. */
export const botDescription =
  "This is a private Eva assistant. If it is yours: press Start, then send the pairing code from Eva's Settings page (Connections, Telegram).";
/** The line on the bot's profile. 120 characters at most. */
export const botShortDescription = "A private Eva assistant.";

/** The menu that everyone sees. The paired chat gets the whole list in its own scope. */
export const strangerCommands: readonly { command: string; description: string }[] = [
  { command: "start", description: "Start the bot" },
  { command: "help", description: "Show the commands" },
];

/** A start can wait this long for a 429; each step runs once per start. */
const setupPolicy = { waitBudgetMs: 30_000 };

export interface BotSetupOptions {
  readonly sender: TelegramSender;
  readonly state: BotState;
  readonly saveState: () => void;
  readonly logger?: Logger;
}

/**
 * Turns topics on once for each bot, and sets its texts once. The state keeps what Eva did for
 * each bot id: an owner who turns topics off later in @BotFather keeps them off, and a new bot
 * gets its own turn. A refused step tries again at the next start only.
 */
export async function setUpBot(me: BotInfo, options: BotSetupOptions): Promise<void> {
  const key = String(me.id);
  const setup = (options.state.botSetup ??= {});
  const done = new Set(setup[key] ?? []);
  const record = (step: string): void => {
    done.add(step);
    setup[key] = [...done];
    options.saveState();
  };
  if (!done.has("topics")) {
    // The owner turned topics on already, or Eva turns them on now. An older Bot API gives no field.
    if (me.has_topics_enabled === true) record("topics");
    else if (me.has_topics_enabled === false && (await tryCall(options.sender, "setMySettings", topicSettings))) {
      options.logger?.log("info", "Eva turned on topics in the private chat with her Telegram bot.");
      record("topics");
    }
  }
  if (!done.has("descriptions")) {
    const described = await setIfEmpty(options.sender, "Description", "description", botDescription);
    const short = await setIfEmpty(options.sender, "ShortDescription", "short_description", botShortDescription);
    if (described && short) record("descriptions");
  }
}

/** Topics on, in a sidebar, and a topic that the owner opens becomes a new chat with Eva. */
const topicSettings = {
  has_topics_enabled: true,
  allows_users_to_create_topics: true,
  has_topic_sidebar: true,
};

/**
 * The command menu: start and help for everyone, and the whole list in the paired chat. When
 * Telegram refuses the chat's own menu, the whole list goes to everyone, as before scopes.
 */
export async function registerMenus(
  sender: TelegramSender,
  commands: readonly { command: string; description: string }[],
  pairedChatId: number | null,
): Promise<void> {
  if (pairedChatId !== null) {
    const scoped = await tryCall(
      sender,
      "setMyCommands",
      { commands, scope: { type: "chat", chat_id: pairedChatId } },
      { waitBudgetMs: 120_000 },
    );
    if (!scoped) {
      await tryCall(sender, "setMyCommands", { commands }, { waitBudgetMs: 120_000 });
      return;
    }
  }
  await tryCall(sender, "setMyCommands", { commands: strangerCommands }, { waitBudgetMs: 120_000 });
}

/**
 * Sets one text of the bot only when it is empty: the owner may have written their own text in
 * BotFather. True when the text is in place, Eva's or the owner's.
 */
async function setIfEmpty(
  sender: TelegramSender,
  name: "Description" | "ShortDescription",
  field: "description" | "short_description",
  text: string,
): Promise<boolean> {
  let current: Record<string, unknown>;
  try {
    current = await sender.callWithRetry<Record<string, unknown>>(`getMy${name}`, {}, setupPolicy);
  } catch (error) {
    sender.logFailedCall(`getMy${name}`, error);
    return false;
  }
  const existing = current[field];
  if (typeof existing === "string" && existing.trim().length > 0) return true;
  return tryCall(sender, `setMy${name}`, { [field]: text });
}

/** A call that logs its failure and says whether it worked. */
async function tryCall(
  sender: TelegramSender,
  method: string,
  params: Record<string, unknown>,
  policy: { readonly waitBudgetMs: number } = setupPolicy,
): Promise<boolean> {
  try {
    await sender.callWithRetry(method, params, policy);
    return true;
  } catch (error) {
    sender.logFailedCall(method, error);
    return false;
  }
}
