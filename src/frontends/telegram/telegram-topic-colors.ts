/**
 * The color of a topic's icon tells its kind. Telegram takes only six colors in `createForumTopic`
 * (`icon_color`).
 */
import { TelegramError } from "./telegram-api.ts";

export type TopicKind = "assistant" | "project" | "schedule";

const colors: Readonly<Record<TopicKind, number>> = {
  /** Blue. */
  assistant: 0x6fb9f0,
  /** Yellow: a Project chat and a specialist. */
  project: 0xffd67e,
  /** Violet. */
  schedule: 0xcb86db,
};

export function topicColor(kind: TopicKind): number {
  return colors[kind];
}

/** True when Telegram refused the color of a new topic. The description is its only signal. */
export function refusesTopicColor(error: unknown): boolean {
  return error instanceof TelegramError && error.code === 400 && /icon_color|ICON/i.test(error.description);
}
