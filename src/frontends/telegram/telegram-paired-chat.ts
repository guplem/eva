/** The paired chat and the person who may act in it. What a stranger gets is in `telegram-pairing.ts`. */
import { forgetOtherChats, moveChat, type BotState } from "./telegram-state.ts";

export interface TelegramPairedChatOptions {
  readonly allowedChatId: number | null;
  /** Null for a chat paired before Eva kept the person: then the chat id alone decides. */
  readonly allowedUserId: number | null;
  readonly state: BotState;
  readonly saveState: () => void;
  readonly onPaired: (chatId: number, userId: number | null) => void;
}

export class TelegramPairedChat {
  private readonly options: TelegramPairedChatOptions;
  private allowedChatId: number | null;
  private allowedUserId: number | null;

  constructor(options: TelegramPairedChatOptions) {
    this.options = options;
    this.allowedChatId = options.allowedChatId;
    this.allowedUserId = options.allowedUserId;
  }

  /** The paired chat, or null before the pairing. */
  chat(): number | null {
    return this.allowedChatId;
  }

  isAllowedSender(userId: number | undefined): boolean {
    return this.allowedUserId === null || userId === this.allowedUserId;
  }

  pair(chatId: number, userId: number | null): void {
    this.allowedChatId = chatId;
    this.allowedUserId = userId;
    if (forgetOtherChats(this.options.state, chatId)) this.options.saveState();
    this.options.onPaired(chatId, userId);
  }

  /** The pairing and the topics follow a chat that got a new id. False when it is not the paired chat. */
  move(from: number, to: number): boolean {
    if (from !== this.allowedChatId) return false;
    this.allowedChatId = to;
    this.options.onPaired(to, this.allowedUserId);
    if (moveChat(this.options.state, from, to)) this.options.saveState();
    return true;
  }
}
