/** The skeletons of a chat: its list, its header, its turns and its details. */
import { Fragment, type ReactElement } from "react";
import { Icon } from "../ui/icons.tsx";
import { Skeleton, copies, Line, Text, Ghost, widthAt, indexesOf } from "../ui/skeleton-parts.tsx";
import { ListSkeleton } from "../ui/Loading.tsx";
import { ComposerSkeleton } from "../composer/ComposerSkeleton.tsx";

/** The buttons under each answer of Eva. */
const answerActions = ["Retry", "Fork", "Copy"];

/** The open chat while its turns load: the list holds no turns, so each chat reads its own (#1046). */
export function ChatSkeleton(): ReactElement {
  return (
    <Skeleton label="Loading the chat…" className="chat-skeleton">
      <ConversationSkeleton />
    </Skeleton>
  );
}

/** The details of the open chat while its turns load. */
export function ChatPanelLoading(): ReactElement {
  return (
    <Skeleton label={undefined} className="chat-panel-skeleton">
      <ChatPanelSkeleton />
    </Skeleton>
  );
}

/**
 * A chat: a question of the person, then an answer of Eva, twice, and the message box. It uses
 * the classes of the chat, so the visor sits at the bottom of the answer, as in the chat.
 */
export function ConversationSkeleton(): ReactElement {
  return (
    <div className="branches">
      <div className="branch">
        {[0, 1].map((turn) => (
          <Fragment key={turn}>
            <div className="msg me">
              <div className="message user" {...(turn === 0 ? copies(".message.user", "top right") : {})}>
                <div className="who">
                  <Text width="22px" />
                </div>
                <Text width={turn === 0 ? "180px" : "120px"} />
              </div>
            </div>
            <div className="msg">
              <span className="mk s skeleton-visor" {...(turn === 0 ? copies(".msg .mk") : {})} />
              <div className="message answer" {...(turn === 0 ? copies(".message.answer", "left top") : {})}>
                <div className="step-fold">
                  <button className="steps-line skeleton-ghost" disabled>
                    <Icon name="check" />
                    <span className="pill step-pill steps-count">3 steps</span>
                    <span className="steps-last">
                      <span className="pill step-pill">Command</span>
                    </span>
                  </button>
                </div>
                {/* The first answer is short, as most answers are, so its visor sits where the real one does. */}
                <div className="answer-body">
                  {turn === 1 && <Text width="88%" />}
                  <Text width={turn === 0 ? "56%" : "68%"} />
                </div>
                <div className="answer-actions">
                  {answerActions.map((action) => (
                    <button key={action} className="ghost" disabled>
                      <Ghost className="icon" />
                      <Ghost>{action}</Ghost>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </Fragment>
        ))}
        <ComposerSkeleton />
      </div>
    </div>
  );
}

/** The chat list, beside a chat: its title, the New button and the search. */
export function ChatListSkeleton(): ReactElement {
  return (
    <div className="sidebar has-list">
      <div className="sidebar-list">
        <div className="chat-list-header" {...copies(".chat-list-header", "left top right")}>
          <h2>Chats</h2>
          <button className="primary wide-only skeleton-ghost" disabled {...copies(".chat-list-header .primary")}>
            <Icon name="plus" /> New
          </button>
        </div>
        <label className="chat-search skeleton-ghost" {...copies(".chat-search")}>
          <Icon name="search" />
          <input disabled placeholder="Search chats" />
        </label>
        <ListSkeleton shape="chats" rows={5} />
      </div>
    </div>
  );
}

/** The header of a chat: the name of the chat, and the button that opens the list on a phone. */
export function ChatHeaderSkeleton(): ReactElement {
  return (
    <div className="main-header chat-header" {...copies(".main-header")}>
      <button className="menu-button icon-button" disabled {...copies(".menu-button")}>
        <Ghost className="icon" />
      </button>
      <div className="header-text">
        <h1>
          <Text width="180px" />
        </h1>
        <div className="sub">
          <Text width="140px" />
        </div>
      </div>
    </div>
  );
}

/** The details at the right of a chat, when the person keeps them shown. */
export function ChatPanelSkeleton(): ReactElement {
  return (
    <div className="chat-panel-frame open" {...copies(".chat-panel-frame")}>
      <div className="chat-panel">
        <h2>
          <Text width="72px" />
        </h2>
        {indexesOf(6).map((index) => (
          <Line key={index} width={widthAt(index)} />
        ))}
      </div>
    </div>
  );
}
