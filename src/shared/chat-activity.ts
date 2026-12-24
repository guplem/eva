/** The facts that say when something last happened in a chat. */
export interface ChatActivityFacts {
  readonly lastTurnAt: string | null;
  readonly createdAt: string;
  readonly remindedAt: string | null;
}

/**
 * The ISO time that each front end sorts a chat by: the last turn, or the start. A chat that came back with a
 * reminder counts from its return (#1521), so an old chat does not come back at the bottom.
 */
export function chatActivityTime(chat: ChatActivityFacts): string {
  const last = chat.lastTurnAt ?? chat.createdAt;
  return chat.remindedAt !== null && chat.remindedAt > last ? chat.remindedAt : last;
}
