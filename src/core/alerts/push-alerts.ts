import type { Logger } from "../../shared/logger.ts";
import type { HomePaths } from "../settings/home.ts";
import type { Alert } from "./alert-center.ts";
import type { NotificationKind } from "./chat-notifications.ts";
import { WebPush, type PushDevice, type PushSender, type PushSubscriptionInput } from "./web-push.ts";

/** What Eva sends to the devices: an alert, or a chat's notice with its own title and page. */
interface PushedAlertInput extends Alert {
  readonly title?: string;
  /** The page that a tap opens. Without it, the device picks the page from the key. */
  readonly url?: string;
}

/** An alert as a device reads it after a push. The number lets the device show each alert once. */
export interface PushedAlert extends PushedAlertInput {
  readonly seq: number;
}

/**
 * How many alerts a device can read after a push: the newest is the one it shows. The chats push
 * too, and each device reads only its own, so the list keeps more than one device needs.
 */
const recentAlertCount = 30;

export interface PushAlertsOptions {
  readonly paths: HomePaths;
  readonly now: () => Date;
  /** Sends the push to a device. A test replaces it. */
  readonly send?: PushSender;
  readonly logger?: Logger;
  readonly isHub: () => boolean;
  /** The id of the device that holds a device login, or null for a login with the token. */
  readonly deviceIdOf: (deviceToken: string) => string | null;
}

/** Eva's alerts and the notices of the chats as notifications on the person's devices. */
export class PushAlerts {
  private readonly options: PushAlertsOptions;
  private readonly webPush: WebPush;
  /**
   * The newest alerts, newest first, which a device's service worker reads after a push. Each one
   * keeps the devices that got it, so a device reads only its own.
   */
  private readonly recentAlerts: { readonly alert: PushedAlert; readonly endpoints: ReadonlySet<string> }[];
  /** The number of the last alert that went to the devices. */
  private pushedCount: number;

  constructor(options: PushAlertsOptions) {
    this.options = options;
    this.webPush = new WebPush({
      paths: options.paths,
      now: options.now,
      ...(options.send === undefined ? {} : { send: options.send }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    this.recentAlerts = [];
    this.pushedCount = 0;
  }

  /** The public key that a device needs to subscribe, and whether this machine sends the alerts. */
  key(): { readonly publicKey: string; readonly isHub: boolean } {
    return { publicKey: this.webPush.publicKey(), isHub: this.options.isHub() };
  }

  devices(): PushDevice[] {
    return this.webPush.devices();
  }

  /** `deviceToken` is the caller's device login, or null for a login with the token. */
  subscribe(subscription: PushSubscriptionInput, label: string, deviceToken: string | null): void {
    const deviceId = deviceToken === null ? null : this.options.deviceIdOf(deviceToken);
    this.webPush.subscribe(subscription, label, deviceId);
  }

  unsubscribe(endpoint: string): boolean {
    return this.webPush.unsubscribe(endpoint);
  }

  /** False when the device has no subscription. */
  setKinds(endpoint: string, kinds: readonly NotificationKind[]): boolean {
    return this.webPush.setKinds(endpoint, kinds);
  }

  /**
   * A page of a device is in view, with the chats that it shows, or went out of view. Eva sends
   * that device no alert while one of its pages is in view, and no chat's answer while one of its
   * pages shows that chat. `chats` null: a page from before #614, which holds back every chat's push.
   * `endpoint` null: the device gets no notifications. `active`: the person used the page a short
   * time ago, so Eva sends no device a notification of a chat that the page shows (#1136).
   * False when Eva keeps no claim: the address has no subscription, or too many pages claim.
   */
  markInView(
    endpoint: string | null,
    pageId: string,
    inView: boolean,
    chats: readonly string[] | null = [],
    active = false,
  ): boolean {
    return this.webPush.markInView(endpoint, pageId, inView, chats, active);
  }

  /** Ends the subscriptions of each device login that is gone. A subscription with no device login stays. */
  keepDevices(ids: ReadonlySet<string>): void {
    this.webPush.keepDevices(ids);
  }

  /** Sends a test notification to the devices only, not to Telegram. */
  async test(): Promise<void> {
    await this.send(
      {
        key: "push_test",
        level: "news",
        message: "This is a test notification from Eva.",
        at: this.options.now().toISOString(),
      },
      null,
    );
  }

  /**
   * The newest alerts, newest first: a device shows the first one after a push. With an endpoint,
   * only the alerts that went to that device.
   */
  recent(endpoint: string | null = null): readonly PushedAlert[] {
    return this.recentAlerts
      .filter((entry) => endpoint === null || entry.endpoints.has(endpoint))
      .map((entry) => entry.alert);
  }

  /**
   * `kind` null is a test: it goes to every device. `sessionId`: the chat whose page in view holds
   * the alert back, or null for any page in view. `readChat`: the chat of the alert, which goes to
   * no device while the person reads that chat on any device.
   */
  async send(
    alert: PushedAlertInput,
    kind: NotificationKind | null,
    sessionId: string | null = null,
    readChat: string | null = null,
  ): Promise<void> {
    const endpoints = this.webPush.recipients(kind, sessionId, readChat);
    // An entry for nobody would push the entries of the other devices out of the short list.
    if (kind !== null && endpoints.length === 0) return;
    this.pushedCount += 1;
    // The entry goes in the list first: a device reads the list as soon as the push wakes it.
    this.recentAlerts.unshift({ alert: { ...alert, seq: this.pushedCount }, endpoints: new Set(endpoints) });
    this.recentAlerts.splice(recentAlertCount);
    await this.webPush.notify(endpoints);
  }
}
