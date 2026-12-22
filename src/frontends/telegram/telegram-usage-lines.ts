/** The usage limit lines of an engine: held during the turn, and sent at its end. */
import type { Eva } from "../../core/eva.ts";
import type { Clock } from "../../shared/clock.ts";
import type { SessionEvent } from "../../shared/events.ts";
import { describeUsageLimit } from "../../shared/usage-limit.ts";
import type { TelegramSender } from "./telegram-sender.ts";
import { usageLimitHtml } from "./telegram-times.ts";

/** A usage limit line. The key is null for a line that always shows. */
interface UsageLine {
  readonly key: string | null;
  readonly text: string;
  /** The same line as HTML, with the reset time in the phone's time zone. */
  readonly html: string;
}

export interface TelegramUsageLinesOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  readonly clock: Clock;
}

export class TelegramUsageLines {
  private readonly options: TelegramUsageLinesOptions;
  /** The usage warnings already sent. The engine repeats a warning at each turn. */
  private readonly shownUsageWarnings: Set<string>;
  /** The usage limit lines of each running turn, sent at its end. */
  private readonly usageLines: Map<string, UsageLine[]>;

  constructor(options: TelegramUsageLinesOptions) {
    this.options = options;
    this.shownUsageWarnings = new Set();
    this.usageLines = new Map();
  }

  /** Keeps the line of a usage limit for the turn end, with the warning key that it marks once it is sent. */
  hold(event: Extract<SessionEvent, { kind: "usage_limit" }>): void {
    // A refusal always shows, because it explains the failed turn. With no reset time, the key could never change.
    const key =
      event.status === "warning" && event.resetsAt !== null
        ? `${event.window} ${event.resetsAt} ${String(Math.floor((event.usedPercent ?? 0) / 10))}`
        : null;
    const held = this.usageLines.get(event.sessionId) ?? [];
    if (key !== null && (this.shownUsageWarnings.has(key) || held.some((line) => line.key === key))) return;
    // A server clock is often UTC, so the reset time uses the person's time zone setting.
    const timeZone = this.options.eva.settings.public().config.timeZone ?? undefined;
    const now = this.options.clock.now();
    const clock = this.options.eva.settings.displayFormat().clock;
    const text = describeUsageLimit(event, now, timeZone, clock);
    const html = usageLimitHtml(event, now, timeZone, clock);
    this.usageLines.set(event.sessionId, [...held, { key, text, html }]);
  }

  /** Taken at the turn-end event, so a slow send never picks up a line of the next turn. */
  take(sessionId: string): readonly UsageLine[] {
    const lines = this.usageLines.get(sessionId) ?? [];
    this.usageLines.delete(sessionId);
    return lines;
  }

  /**
   * Quiet, because the answer or the failure next to it rings the phone. A warning goes once for
   * each window, reset time and 10% step, so a person still learns that the limit gets closer.
   */
  async send(lines: readonly UsageLine[], chatId: number, topicId: number | null): Promise<void> {
    for (const line of lines) {
      if (line.key !== null && this.shownUsageWarnings.has(line.key)) continue;
      const sent = await this.options.sender.sendHtml(chatId, topicId, line.html, line.text, true);
      if (sent !== null && line.key !== null) this.shownUsageWarnings.add(line.key);
    }
  }
}
