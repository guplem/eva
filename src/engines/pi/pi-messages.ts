/** The messages of pi's records, and the usage and the context size that they name. */
import type { TurnUsage } from "../../shared/events.ts";

export interface PiMessage {
  readonly role?: string;
  readonly content?: readonly { readonly type: string; readonly text?: string }[];
  readonly stopReason?: string;
  readonly errorMessage?: string;
  readonly model?: string;
  /** The provider that answered, such as `openai-codex`: its login is the one to check after a failure. */
  readonly provider?: string;
  readonly usage?: {
    readonly input?: number;
    readonly output?: number;
    readonly cacheRead?: number;
    readonly cacheWrite?: number;
    readonly cost?: { readonly total?: number };
  };
}

/** Null when the provider reports no usage, so the web app says "Not known" instead of 0 tokens. */
export function contextOf(message: PiMessage): number | null {
  const total = (message.usage?.input ?? 0) + (message.usage?.cacheRead ?? 0) + (message.usage?.cacheWrite ?? 0);
  return total > 0 ? total : null;
}

/** The context window of pi's current model, from a `get_state` answer; null when pi names none. */
export function contextWindowOf(state: unknown): number | null {
  const window = (state as { model?: { contextWindow?: unknown } } | undefined)?.model?.contextWindow;
  return typeof window === "number" && Number.isInteger(window) && window > 0 ? window : null;
}

export function addUsage(usage: { -readonly [Key in keyof TurnUsage]: number }, message: PiMessage): void {
  usage.inputTokens += message.usage?.input ?? 0;
  usage.outputTokens += message.usage?.output ?? 0;
  usage.cacheReadTokens += message.usage?.cacheRead ?? 0;
  usage.cacheWriteTokens += message.usage?.cacheWrite ?? 0;
}
