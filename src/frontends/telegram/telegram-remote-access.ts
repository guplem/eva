/**
 * /link and its buttons: the address, or the Tailscale setup steps with a button for each step
 * that Eva can do. Before Tailscale works, this chat is the only way from the phone to Eva.
 */
import type { Eva } from "../../core/eva.ts";
import { button, copyButton } from "./telegram-buttons.ts";
import type { RemoteAccess } from "../../core/remote-access/remote-access.ts";
import {
  actionLabel,
  describeAccess,
  remoteAccessStep,
  setupSteps,
  turnOnLabel,
} from "../../core/remote-access/steps.ts";
import type { TelegramSender } from "./telegram-sender.ts";

const installPollMs = 3_000;
/** The Windows installer can wait for a person at the machine; the watcher's own run ends at 15 minutes. */
const installWaitLimitMs = 16 * 60_000;

export interface TelegramRemoteAccessOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  /** Waits between two reads of the install, and returns early when the bot stops. */
  readonly sleep: (ms: number) => Promise<void>;
  readonly stopped: () => boolean;
  /** True once a restart was asked for: a second tap must not restart Eva again. */
  readonly restarting: () => boolean;
  readonly restart: () => void;
}

export class TelegramRemoteAccess {
  private readonly options: TelegramRemoteAccessOptions;
  /** True while the first tap sends its message: Eva asks for the restart only after it. */
  private turningOn: boolean;

  constructor(options: TelegramRemoteAccessOptions) {
    this.options = options;
    this.turningOn = false;
  }

  /** The address, or the setup steps with a button for each step that Eva can do. */
  async show(chatId: number, topicId: number | null, access: RemoteAccess | null): Promise<void> {
    const actions =
      access === null ? [] : setupSteps(access).flatMap((step) => (step.action === null ? [] : [step.action]));
    const buttons =
      access === null
        ? [button(turnOnLabel, "t:serve", "success")]
        : actions.map((action) =>
            // An install moves on to the next step, as an Install of an update does.
            button(actionLabel(action), `t:${action}`, action === "install" ? "success" : undefined),
          );
    // A long address is hard to select on a phone: a button copies it.
    const url = access?.url ?? null;
    const copy = url === null ? null : copyButton("Copy the address", url);
    const rows = [...(buttons.length === 0 ? [] : [buttons]), ...(copy === null ? [] : [[copy]])];
    await this.options.sender.send(
      chatId,
      topicId,
      describeAccess({ remoteAccess: access, forPhone: true }).join("\n"),
      rows.length === 0 ? undefined : { inline_keyboard: rows },
    );
  }

  /**
   * A button press. The bot runs it apart from its poll loop: an install takes minutes, and
   * `tailscale up` waits for its link.
   */
  async run(chatId: number, topicId: number | null, action: "install" | "sign_in" | "serve"): Promise<void> {
    const eva = this.options.eva;
    const send = (text: string): Promise<number | null> => this.options.sender.send(chatId, topicId, text);
    const before = eva.status().remoteAccess;
    if (action === "serve") {
      await this.turnOn(chatId, topicId, before);
      return;
    }
    if (before === null) {
      await send("Phone access is off on this machine. Send /link to turn it on.");
      return;
    }
    // A second tap must not start a second wait, which would post a second answer.
    if ((before.busy ?? null) !== null) {
      await send("Eva is on it already. Send /link in a moment to see the result.");
      return;
    }
    if (action === "sign_in") {
      // The sign-in starts before the first message, so a second tap during the send finds it busy.
      const signedIn = eva.phoneAccess.signIn();
      await send("Asking Tailscale for a sign-in link…");
      await this.show(chatId, topicId, await signedIn);
      return;
    }
    // A tap on an old message: the install step may be over, or Eva may not install here.
    if (before.canInstall !== true || remoteAccessStep(before) !== "install") {
      await this.show(chatId, topicId, before);
      return;
    }
    eva.phoneAccess.install();
    await send("Installing Tailscale… Eva answers here when it ends.");
    await this.show(chatId, topicId, await this.waitForInstall());
  }

  /**
   * The phone turns phone access on, as a logged-in web page can: the paired owner already
   * allows each new browser from here. The setting stays on the machine. The watcher starts only
   * at a start, so Eva restarts.
   */
  private async turnOn(chatId: number, topicId: number | null, access: RemoteAccess | null): Promise<void> {
    if (access !== null) {
      await this.show(chatId, topicId, access);
      return;
    }
    if (this.turningOn || this.options.restarting()) {
      await this.options.sender.send(chatId, topicId, "Eva restarts already.");
      return;
    }
    this.turningOn = true;
    try {
      this.options.eva.settings.update({ remoteAccess: { tailscaleServe: true } });
      await this.options.sender.send(
        chatId,
        topicId,
        "Phone access is on. Eva restarts now to start it. Send /link in a minute for the next step.",
      );
      this.options.restart();
    } finally {
      this.turningOn = false;
    }
  }

  /** Waits until the install ends, reading the status as the web page does. */
  private async waitForInstall(): Promise<RemoteAccess | null> {
    for (let waited = 0; waited < installWaitLimitMs && !this.options.stopped(); waited += installPollMs) {
      const access = this.options.eva.status().remoteAccess;
      if (access?.busy !== "installing") return access;
      await this.options.sleep(installPollMs);
    }
    return this.options.eva.status().remoteAccess;
  }
}
