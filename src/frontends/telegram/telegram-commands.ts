/**
 * Runs a typed command, or the help button of one. A new command changes two places: the menu list
 * `commands` in `telegram-bot.ts`, and the switch here. A command that the menu must not show, such as
 * `/schedules`, goes in the extra names of the `parseText` call in `telegram-bot.ts` instead of the list.
 * A command with a button under /help also goes in `telegram-help.ts`.
 */
import { maxLogEntries, type Eva } from "../../core/eva.ts";
import { describeLogEntries, describeStatusLines, describeSync, describeToolVersions } from "../cli/client.ts";
import type { TelegramApprovals } from "./telegram-approvals.ts";
import type { TelegramBackground } from "./telegram-background.ts";
import type { TelegramChats } from "./telegram-chats.ts";
import type { TelegramConflicts } from "./telegram-conflicts.ts";
import type { TelegramEvaWork } from "./telegram-eva-work.ts";
import { splitForTelegram } from "./telegram-format.ts";
import { helpKeyboard, helpText } from "./telegram-help.ts";
import type { TelegramNewChats } from "./telegram-new-chats.ts";
import type { TelegramProjects } from "./telegram-projects.ts";
import type { TelegramRemoteAccess } from "./telegram-remote-access.ts";
import type { TelegramRename } from "./telegram-rename.ts";
import type { TelegramRestart } from "./telegram-restart.ts";
import { messageLimit, type TelegramSender } from "./telegram-sender.ts";
import type { TelegramStop } from "./telegram-stop.ts";
import type { TelegramUpdates } from "./telegram-updates.ts";

const defaultLogCount = 20;

export interface TelegramCommandsOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  /** The commands of the menu, for /help. */
  readonly commands: readonly { command: string; description: string }[];
  readonly background: TelegramBackground;
  readonly newChats: TelegramNewChats;
  readonly chats: TelegramChats;
  readonly stop: TelegramStop;
  readonly rename: TelegramRename;
  readonly approvals: TelegramApprovals;
  readonly evaWork: TelegramEvaWork;
  readonly conflicts: TelegramConflicts;
  readonly remoteAccess: TelegramRemoteAccess;
  readonly updates: TelegramUpdates;
  readonly restart: TelegramRestart;
  readonly projects: TelegramProjects;
}

export class TelegramCommands {
  private readonly options: TelegramCommandsOptions;

  constructor(options: TelegramCommandsOptions) {
    this.options = options;
  }

  async handle(
    chatId: number,
    topicId: number | null,
    name: string,
    rest: readonly string[],
    after: string,
  ): Promise<void> {
    switch (name) {
      case "new":
        // The words after the command keep their lines: they are the new chat's first message.
        await this.options.newChats.openChat(chatId, topicId, after);
        return;
      case "delete":
        await this.options.chats.askDelete(chatId, topicId);
        return;
      case "chats":
        await this.options.chats.list(chatId, topicId, rest.join(" "));
        return;
      case "stop":
        await this.options.stop.stopWork(chatId, topicId);
        return;
      case "rename":
        await this.options.rename.renameChat(chatId, topicId, rest);
        return;
      case "status":
        // A tool can take seconds to give its version, so the other messages do not wait for it.
        this.options.background.inBackground(chatId, topicId, async () => {
          const tools = (await this.options.eva.tools.versions()).tools;
          // A card can be far up in a topic, or missing: the button sends each one again.
          const waiting = this.options.approvals.statusLine();
          const lines = [
            ...describeStatusLines(this.options.eva.status(), null, {
              link: "Send /link for every step.",
              sync: "Send /sync to send the notes.",
            }),
            describeToolVersions(tools),
            ...(waiting === null ? [] : [waiting.text]),
          ];
          await this.options.sender.send(chatId, topicId, lines.join("\n"), waiting?.replyMarkup);
        });
        return;
      case "evawork":
      case "schedules":
        await this.options.evaWork.list(chatId, topicId);
        return;
      case "sync":
        this.options.background.runApart(chatId, topicId, "Syncing…", async () =>
          describeSync(await this.options.eva.vault.syncNow()),
        );
        return;
      case "conflicts":
        this.options.background.inBackground(chatId, topicId, () => this.options.conflicts.list(chatId, topicId));
        return;
      case "link":
        await this.options.remoteAccess.show(chatId, topicId, this.options.eva.status().remoteAccess);
        return;
      case "update":
        this.options.background.inBackground(chatId, topicId, () => this.options.updates.offer(chatId, topicId));
        return;
      case "logs": {
        const asked = Number.parseInt(rest[0] ?? "", 10);
        // The core gives at most this many, so a larger count must not look as if it worked.
        const count = Number.isNaN(asked) || asked < 1 ? defaultLogCount : Math.min(asked, maxLogEntries);
        const entries = this.options.eva.recentLogs({ minimumLevel: "warn", limit: count });
        for (const part of splitForTelegram(describeLogEntries(entries), messageLimit))
          await this.options.sender.send(chatId, topicId, part);
        if (asked > maxLogEntries)
          await this.options.sender.send(chatId, topicId, `/logs shows at most ${String(maxLogEntries)} entries.`);
        return;
      }
      case "restart":
        await this.options.restart.ask(chatId, topicId);
        return;
      case "projects":
        await this.options.projects.list(chatId, topicId, rest.join(" "));
        return;
      default:
        await this.options.sender.send(chatId, topicId, helpText(this.options.commands), helpKeyboard());
    }
  }
}
