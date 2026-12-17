/**
 * The sheet that asks where a share from the Android share menu goes (#1391). Chrome lets a web app have one entry in
 * the share menu, so the choice of a new chat or an existing chat lives here, on the page that the share opens.
 */
import { useState, type ReactElement } from "react";
import type { ListedSession } from "./api.ts";
import { chatActivity, chatTime, groupChats, shareChoices, type ShareChoice } from "./chat-list.ts";
import { ChatItemText, ChatSearchField } from "./ChatListParts.tsx";
import { Dialog } from "./Dialog.tsx";
import { Icon } from "./icons.tsx";

export function ShareChooser({
  sessions,
  onNewChat,
  onPick,
  onCancel,
}: {
  /** Every listed session: a chat opens its newest branch, so the forks count too. */
  readonly sessions: readonly ListedSession[];
  readonly onNewChat: () => void;
  readonly onPick: (choice: ShareChoice<ListedSession>) => void;
  /** Cancel, Back and a drag down drop the share, as Back does in the share target of a native app. */
  readonly onCancel: () => void;
}): ReactElement {
  const [query, setQuery] = useState("");
  const choices = shareChoices(sessions, query);
  const now = new Date();
  return (
    <Dialog label="Share with Eva" closeLabel="Cancel" onClose={onCancel}>
      <h2>Share with Eva</h2>
      <button className="primary large" onClick={onNewChat}>
        <Icon name="plus" /> New chat
      </button>
      <ChatSearchField query={query} onChange={setQuery} />
      <div className="share-chooser-chats" role="group" aria-label="Chats">
        {choices.length === 0 && <span className="chip">No chat matches.</span>}
        {groupChats(choices, (choice) => chatActivity(choice.chat), now).map(({ group, chats }) => (
          <section key={group} className="chat-group" aria-label={group}>
            <h3>{group}</h3>
            {chats.map((choice) => (
              <button key={choice.chat.id} className="list-item chat-item" onClick={() => onPick(choice)}>
                <ChatItemText chat={choice.chat} time={chatTime(chatActivity(choice.chat), now)} state={null} />
              </button>
            ))}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
