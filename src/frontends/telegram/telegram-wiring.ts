/** Builds the parts of the bot and gives each one what it needs from the others. No behavior lives here. */
import { dirname, join } from "node:path";
import type { Eva } from "../../core/eva.ts";
import type { Clock } from "../../shared/clock.ts";
import type { Logger } from "../../shared/logger.ts";
import { TelegramAlerts } from "./telegram-alerts.ts";
import type { TelegramApi } from "./telegram-api.ts";
import { TelegramApprovals } from "./telegram-approvals.ts";
import { TelegramBackground } from "./telegram-background.ts";
import { watchedApi, type ChatWatch } from "./telegram-chat-watch.ts";
import { TelegramChats } from "./telegram-chats.ts";
import { TelegramCommands } from "./telegram-commands.ts";
import { TelegramConflicts } from "./telegram-conflicts.ts";
import { TelegramDrafts } from "./telegram-drafts.ts";
import { TelegramEvaWork } from "./telegram-eva-work.ts";
import { TelegramEvents } from "./telegram-events.ts";
import { TelegramFiles } from "./telegram-files.ts";
import { TelegramForwarder } from "./telegram-forward.ts";
import { GoneTopics } from "./telegram-gone-topics.ts";
import { TelegramInbox } from "./telegram-inbox.ts";
import type { ButtonPress } from "./telegram-messages.ts";
import { TelegramNewChats } from "./telegram-new-chats.ts";
import { TelegramOutbox } from "./telegram-outbox.ts";
import type { TelegramPairedChat } from "./telegram-paired-chat.ts";
import { sleepUntilAborted } from "./telegram-poll.ts";
import { TelegramPresses } from "./telegram-presses.ts";
import { TelegramProjects } from "./telegram-projects.ts";
import { TelegramQuestions } from "./telegram-questions.ts";
import { TelegramReactions } from "./telegram-reactions.ts";
import { TelegramRemoteAccess } from "./telegram-remote-access.ts";
import { TelegramRename } from "./telegram-rename.ts";
import { TelegramReplies } from "./telegram-replies.ts";
import { TelegramRestart } from "./telegram-restart.ts";
import { TelegramSender } from "./telegram-sender.ts";
import { targetOf, type BotState } from "./telegram-state.ts";
import { TelegramStop } from "./telegram-stop.ts";
import { TelegramTyping } from "./telegram-typing.ts";
import { TelegramUpdates } from "./telegram-updates.ts";
import { TelegramUsageLines } from "./telegram-usage-lines.ts";

/** The functions run later than the build of the parts, so each one gives the bot's value of that moment. */
export interface TelegramWiringOptions {
  readonly api: TelegramApi;
  readonly eva: Eva;
  readonly statePath: string;
  readonly state: BotState;
  readonly saveState: () => void;
  readonly paired: TelegramPairedChat;
  readonly chatWatch: ChatWatch;
  /** The commands of the menu. */
  readonly commands: readonly { command: string; description: string }[];
  readonly clock: Clock;
  readonly logger?: Logger;
  readonly typingIntervalMs?: number;
  readonly transcribe?: (audio: Uint8Array) => Promise<string>;
  readonly classicMessages?: () => boolean;
  /** Waits before a retry, and returns early when the bot stops. */
  readonly sleep: (ms: number) => Promise<void>;
  /** Aborts when the bot stops. A new run of the bot has a new signal. */
  readonly stopSignal: () => AbortSignal;
  readonly describeError: (error: unknown) => string;
  readonly username: () => string | null;
  readonly failedPress: (query: ButtonPress, error: unknown) => Promise<void>;
}

/** The parts that the bot itself calls. */
export interface TelegramWiring {
  readonly sender: TelegramSender;
  readonly drafts: TelegramDrafts;
  readonly typing: TelegramTyping;
  readonly questions: TelegramQuestions;
  readonly approvals: TelegramApprovals;
  readonly evaWork: TelegramEvaWork;
  readonly stop: TelegramStop;
  readonly alerts: TelegramAlerts;
  readonly inbox: TelegramInbox;
  readonly commands: TelegramCommands;
  readonly events: TelegramEvents;
  readonly presses: TelegramPresses;
}

export function buildTelegramWiring(options: TelegramWiringOptions): TelegramWiring {
  const { api, eva, state, saveState, paired, commands, clock, sleep, describeError, username } = options;
  const logger = options.logger === undefined ? {} : { logger: options.logger };
  const typingIntervalMs = options.typingIntervalMs ?? 4_000;
  // Some functions here name a part from further down, such as `chats` or `events`: the parts need each
  // other in a circle. That is safe, because these functions run only after every part exists.
  const pairedChat = (): number | null => paired.chat();
  const sessionExists = (sessionId: string): boolean => chats.sessionExists(sessionId);
  const stopped = (): boolean => options.stopSignal().aborted;

  // How the bot sends, and how it shows that Eva works.
  const sender = new TelegramSender({
    api: watchedApi(api, options.chatWatch),
    sleep,
    topicGone: (chatId, topicId) => goneTopics.forget(chatId, topicId),
    ...(options.classicMessages === undefined ? {} : { classicMessages: options.classicMessages }),
    ...logger,
  });
  const drafts = new TelegramDrafts({
    api,
    clock,
    // A real wait, not the retry wait: a test that skips the retry waits would spin the draft loop.
    sleep: (ms) => sleepUntilAborted(ms, options.stopSignal()),
    enabled: () => options.classicMessages?.() !== true,
    fallBack: (sessionId) => {
      typing.fallBack(sessionId);
    },
    refreshMs: typingIntervalMs,
    ...logger,
  });
  const typing = new TelegramTyping({
    api,
    eva,
    drafts,
    stopped,
    intervalMs: typingIntervalMs,
  });

  const goneTopics = new GoneTopics({
    state,
    saveState,
    isBusy: (sessionId) => sessionExists(sessionId) && eva.sessions.isBusy(sessionId),
    titleOf: (sessionId) => eva.sessions.list().find((session) => session.id === sessionId)?.title ?? null,
  });

  // The order of the sends, and the work apart from the poll loop.
  const outbox = new TelegramOutbox(sender);
  const background = new TelegramBackground({ sender, describeError });

  // One part for each feature.
  const files = new TelegramFiles({
    api,
    sender,
    vaultPath: () => eva.status().vaultPath,
    describeError,
    offersPath: join(dirname(options.statePath), "telegram-offers.json"),
  });
  const conflicts = new TelegramConflicts({
    eva,
    sender,
    offersPath: join(dirname(options.statePath), "telegram-conflicts.json"),
  });
  const questions = new TelegramQuestions({ eva, sender });
  const approvals = new TelegramApprovals({
    eva,
    sender,
    questions,
    placeOf: (sessionId) => targetOf(state, sessionId, pairedChat()),
    pairedChat,
    inOrder: (sessionId, send) => outbox.inOrder(sessionId, send),
  });
  const replies = new TelegramReplies(sender);
  const restart = new TelegramRestart({ eva, sender });
  const remoteAccess = new TelegramRemoteAccess({
    eva,
    sender,
    sleep,
    stopped,
    restarting: () => restart.isRestarting(),
    restart: () => {
      restart.restart();
    },
  });
  const updates = new TelegramUpdates({ eva, sender });
  const evaWork = new TelegramEvaWork({
    api,
    sender,
    files,
    eva,
    state,
    saveState,
    pairedChat,
    stopTyping: (sessionId) => {
      typing.stop(sessionId);
    },
    // A run of Eva's work can end quiet (#687), so it shows "typing", never a draft.
    startTyping: (chatId, topicId, sessionId) => {
      typing.start(chatId, topicId, sessionId, true);
    },
  });
  const stop = new TelegramStop({ eva, sender, state, drafts, evaWork, pairedChat });
  const rename = new TelegramRename({ eva, sender, state, saveState, describeError, sessionExists });
  const forwarder = new TelegramForwarder({ eva, sender, state, saveState, typing, describeError, sessionExists });
  const chats: TelegramChats = new TelegramChats({
    api,
    sender,
    eva,
    state,
    saveState,
    pairedChat,
    describeError,
    username,
    startTyping: (chatId, topicId, sessionId) => {
      typing.start(chatId, topicId, sessionId);
    },
    forgetLive: (sessionId) => {
      typing.stop(sessionId);
      events.forget(sessionId);
      stop.takeStopped(sessionId);
      forwarder.forgetFirstMessage(sessionId);
      evaWork.forget(sessionId);
    },
    dispatch: (event, waitedAnswer) => events.dispatch(event, waitedAnswer),
  });
  const projects = new TelegramProjects({ eva, sender, chats });
  const newChats = new TelegramNewChats({ eva, sender, state, saveState, forwarder, describeError, username });
  const alerts = new TelegramAlerts({ eva, sender, background, newChats, forwarder, pairedChat });

  // The routers: each one takes what comes in and gives it to the parts above.
  const inbox = new TelegramInbox({
    eva,
    sender,
    state,
    files,
    questions,
    approvals,
    reactions: new TelegramReactions(api, options.logger),
    forwarder,
    ...(options.transcribe === undefined ? {} : { transcribe: options.transcribe }),
    sleep,
    describeError,
    sessionExists,
  });
  const typedCommands = new TelegramCommands({
    eva,
    sender,
    commands,
    background,
    newChats,
    chats,
    stop,
    rename,
    approvals,
    evaWork,
    conflicts,
    remoteAccess,
    updates,
    restart,
    projects,
  });
  const events: TelegramEvents = new TelegramEvents({
    eva,
    sender,
    state,
    outbox,
    drafts,
    typing,
    usage: new TelegramUsageLines({ eva, sender, clock }),
    approvals,
    replies,
    chats,
    evaWork,
    files,
    rename,
    stop,
    pairedChat,
  });
  const presses = new TelegramPresses({
    eva,
    sender,
    state,
    paired,
    inbox,
    commands: typedCommands,
    background,
    approvals,
    replies,
    newChats,
    chats,
    projects,
    files,
    evaWork,
    conflicts,
    remoteAccess,
    updates,
    alerts,
    restart,
    failed: options.failedPress,
  });

  return {
    sender,
    drafts,
    typing,
    questions,
    approvals,
    evaWork,
    stop,
    alerts,
    inbox,
    commands: typedCommands,
    events,
    presses,
  };
}
