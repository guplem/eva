/** The parts that each list of chats shows the same way: the Chats list and the share chooser (#1391). */
import type { ReactElement } from "react";
import type { ListedSession } from "../api/api.ts";
import { chatPreview, type ChatState } from "./chat-list.ts";
import { Icon } from "../ui/icons.tsx";

/** The search field above a list of chats. */
export function ChatSearchField({
  query,
  onChange,
}: {
  readonly query: string;
  readonly onChange: (query: string) => void;
}): ReactElement {
  return (
    <label className="chat-search">
      <Icon name="search" />
      <input
        type="search"
        aria-label="Search chats"
        placeholder="Search chats"
        value={query}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/** The text of a chat's row: the title, the time and one line of the last message. */
export function ChatItemText({
  chat,
  time,
  state,
}: {
  readonly chat: ListedSession;
  readonly time: string;
  readonly state: ChatState;
}): ReactElement {
  return (
    <>
      <span className="chat-item-title">
        {chat.source === "schedule" && <Icon name="clock" label="Eva's work" />}
        {chat.title}
      </span>
      <span className="chat-item-time">{time}</span>
      <span className="chat-item-preview">{chatPreview(chat, state)}</span>
    </>
  );
}
