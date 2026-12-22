/**
 * Starts the Telegram bot of a running Eva. Telegram runs on the hub instance only (lesson 56),
 * whenever it has a bot token, so the bot starts or stops when the hub moves.
 */
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import type { Eva } from "../../core/eva.ts";
import type { MachineRole } from "../../core/instance/hub.ts";
import { loadSecrets, type HomePaths } from "../../core/settings/home.ts";
import { changeSettings, loadSettings } from "../../core/settings/settings.ts";
import { writeFileAtomic } from "../../shared/files.ts";
import type { Logger } from "../../shared/logger.ts";
import { HttpTelegramApi, type TelegramApi } from "./telegram-api.ts";
import { TelegramBot } from "./telegram-bot.ts";
import { botIdOf } from "./telegram-state.ts";

export interface TelegramStartOptions {
  readonly paths: HomePaths;
  readonly eva: Eva;
  readonly logger?: Logger;
  /** A line for the person at the console. */
  readonly writeLine: (line: string) => void;
  /** The Bot API for a token. Default: Telegram itself. */
  readonly api?: (token: string) => TelegramApi;
}

/** Starts the bot when a bot token is saved, with a pairing code while no chat is paired. Null without a token. */
export function startTelegram(options: TelegramStartOptions): TelegramBot | null {
  const { paths } = options;
  const config = loadSettings(paths).config;
  const token = loadSecrets(paths).telegramBotToken;
  if (token === undefined) return null;
  let pairingCode = "";
  if (config.telegram.allowedChatId === null) {
    pairingCode = `EVA-${randomBytes(4).toString("hex").toUpperCase()}`;
    writeFileAtomic(paths.telegramPairingCode, pairingCode);
    options.writeLine(`Telegram is not paired yet. Send ${pairingCode} to your bot.`);
  }
  const bot = new TelegramBot({
    api: options.api?.(token) ?? new HttpTelegramApi({ token }),
    eva: options.eva,
    statePath: paths.telegramState,
    allowedChatId: config.telegram.allowedChatId,
    allowedUserId: config.telegram.allowedUserId,
    botId: botIdOf(token),
    pairingCode,
    onPaired: (chatId, userId) => {
      changeSettings(paths, { telegram: { allowedChatId: chatId, allowedUserId: userId } });
      rmSync(paths.telegramPairingCode, { force: true });
      options.logger?.log("info", "Telegram paired.");
    },
    ...(options.logger === undefined ? {} : { logger: options.logger }),
    // Eva checks the model at each note, so a model chosen in Settings works with no restart.
    transcribe: options.eva.voice.transcribe,
    // Read at each answer, so a change in Settings needs no restart.
    classicMessages: () => options.eva.settings.public().config.telegram.classicMessages,
  });
  // The loop catches its own errors, so a rejection here is a bug: the phone is cut off, and only the page can say so.
  bot.run().catch((error: unknown) => {
    reportStartFailure(options.eva, options.logger, error);
  });
  return bot;
}

interface StoppableBot {
  stop(): Promise<void>;
}

/** The open problem when the bot did not start: the Telegram card on the web page would say that Eva uses it. */
const startProblemKey = "telegram_start";

/** Logs a failed start or a failed poll loop, and tells the web page. The next good start clears it. */
function reportStartFailure(eva: Eva, logger: Logger | undefined, error: unknown): void {
  const reason = eva.redact(error instanceof Error ? error.message : String(error));
  logger?.log("error", "The Telegram bot did not start.", { reason });
  eva.problems.report(startProblemKey, {
    level: "error",
    message: `Eva could not start the Telegram bot: ${reason}`,
    resolvedMessage: "The Telegram bot runs again.",
  });
}

/**
 * Keeps a bot running while this machine is the hub and a token is saved, and none otherwise.
 * A saved, changed or removed token restarts or stops the bot, with no restart of Eva.
 */
export class HubTelegram {
  private readonly eva: Eva;
  private readonly start: () => StoppableBot | null;
  private readonly logger: Logger | undefined;
  private bot: StoppableBot | null;
  /** The changes run one at a time, so a new bot starts only after the old one stopped polling. */
  private changes: Promise<void>;
  private readonly unsubscribeRole: () => void;
  private readonly unsubscribeToken: () => void;

  constructor(eva: Eva, start: () => StoppableBot | null, logger?: Logger) {
    this.eva = eva;
    this.start = start;
    this.logger = logger;
    this.bot = null;
    this.changes = Promise.resolve();
    void this.queue(() => this.follow(eva.hub.role()));
    this.unsubscribeRole = eva.hub.onChange((role) => {
      void this.queue(() => this.follow(role));
    });
    this.unsubscribeToken = eva.settings.onTelegramTokenChange(() =>
      this.queue(async () => {
        await this.halt();
        await this.follow(this.eva.hub.role());
      }),
    );
  }

  /** Stops the bot, if one runs, and stops following the role and the token. */
  async stop(): Promise<void> {
    this.unsubscribeRole();
    this.unsubscribeToken();
    await this.queue(() => this.halt());
  }

  /** Runs a change after the ones before it. The returned promise never rejects: a save must not fail on it. */
  private queue(change: () => Promise<void>): Promise<void> {
    this.changes = this.changes.then(change).catch((error: unknown) => {
      this.logger?.log("error", "A change of the Telegram bot failed.", { reason: String(error) });
    });
    return this.changes;
  }

  private async follow(role: MachineRole): Promise<void> {
    if (role === "hub" && this.bot === null) this.bot = this.startBot();
    else if (role === "satellite") await this.halt();
  }

  private startBot(): StoppableBot | null {
    try {
      const bot = this.start();
      this.eva.problems.report(startProblemKey, null);
      return bot;
    } catch (error) {
      reportStartFailure(this.eva, this.logger, error);
      return null;
    }
  }

  private async halt(): Promise<void> {
    const running = this.bot;
    this.bot = null;
    // No bot should run now, such as on a satellite, so a failed start is no longer a problem.
    this.eva.problems.report(startProblemKey, null);
    await running?.stop();
  }
}
