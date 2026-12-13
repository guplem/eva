/**
 * What the pages of one chat share (#1130): the page that the chat pins, the way to pin one, and a
 * count that grows after each turn and each Save. Each frame loads its page again when the count
 * grows, so a page that Eva changed shows its new version by itself.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

export interface ChatPageState {
  /** The vault path of the saved page that the chat pins, or null. */
  readonly pinned: string | null;
  /** Pins a page by its marker path, or unpins with null. Null in a chat that pins nothing, such as a Project chat. */
  readonly onPin: ((path: string | null) => Promise<void>) | null;
  /** Grows when a page may have changed. */
  readonly version: number;
  /** Tells every frame of the chat that a page moved, such as after Save or Remove. */
  readonly onChanged: () => void;
  /** The id of the shown chat, or null before the chat has one (#1379). Eva suggests the folder of its project. */
  readonly chat: string | null;
  /**
   * The key of the message box of the shown chat, where "Tell Eva" puts its text (#1379). Null for a chat with no
   * box, such as a closed chat: a text there would wait where the person never sees it.
   */
  readonly box: string | null;
}

export const ChatPages = createContext<ChatPageState>({
  pinned: null,
  onPin: null,
  version: 0,
  onChanged: () => undefined,
  chat: null,
  box: null,
});

export function useChatPages(): ChatPageState {
  return useContext(ChatPages);
}

/**
 * The state of the pages of one chat. `turns` names the stored turns of the chat and its forks: when
 * it changes, a turn ended, and each frame loads its page again.
 */
export function useChatPageState(
  turns: string,
  pinned: string | null,
  onPin: ChatPageState["onPin"],
  chat: string | null,
  takesMessages = true,
): ChatPageState {
  const [version, setVersion] = useState(0);
  const onChanged = useCallback(() => setVersion((count) => count + 1), []);
  const seenTurns = useRef(turns);
  useEffect(() => {
    if (seenTurns.current === turns) return;
    seenTurns.current = turns;
    onChanged();
  }, [turns, onChanged]);
  const box = takesMessages ? chat : null;
  return useMemo(
    () => ({ pinned, onPin, version, onChanged, chat, box }),
    [pinned, onPin, version, onChanged, chat, box],
  );
}

/** True when the pin names the file that a frame shows. Windows and macOS ignore the case of a path. */
export function isPinned(pinned: string | null, shownPath: string): boolean {
  return pinned !== null && pinned.toLowerCase() === shownPath.toLowerCase();
}
