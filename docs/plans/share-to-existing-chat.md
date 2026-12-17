# Plan: share to a new chat or to an existing chat (#1391)

## Goal

After a share from the Android share menu, Eva shows a "Share with Eva" sheet. The sheet offers "New chat" and the recent chats. A pick of a chat puts the shared text and files in that chat's message box. Eva sends nothing.

## Design

- Keep one `share_target` in `manifest.webmanifest`. The service worker does not change.
- Keep the landing page: the service worker opens `/?shared=1`, and `main.tsx` opens the New chat page.
- `NewChatDraft.tsx` takes a share today when the box can attach (`takesShare`). At that moment, it asks if a share waits. If a share waits and a chat exists, it shows the chooser. Otherwise it takes the share into the new chat, as today.
- `AssistantView.tsx` gives the New chat page the listed sessions, so the chooser lists the same chats as the Chats list.
- `share-choice.ts` (new, pure): the choices of the chooser from the sessions and a search query. Each choice names its root chat and the branch that opens: `firstShownBranch` of its tree.
- `ShareChooser.tsx` (new): the shared `Dialog` with "Share with Eva" as its label. A search field, the "New chat" button, then the chats in the groups of the Chats list (Today, This week, Older). The close button is "Cancel".
- `new-chat-text.ts`: `takeShareIntoChat(branchId)` takes the share into the box of that branch, and opens `#/chat/<branchId>`. The text goes after the typed text, and its chip says "another app". The files wait in `pendingFiles` under the branch id, the files key of the chat's box.
- `shared-items.ts`: `hasShare(caches)` tells if a share waits. `dropShare(caches)` deletes it.

## Gaps and decisions

1. **Which chats.** The Assistant chats that are not archived, the newest first: the same chats as the Chats list (`AssistantView.tsx`). Project chats stay out: they live on the Projects page, and a general project chat cannot attach files.
2. **Which branch.** The branch with the newest activity (`firstShownBranch`), which a chat shows when it opens. The `#/chat/<id>` link opens that exact branch, also when the chat was open on another branch before.
3. **Cancel.** "Cancel", Back and a drag down drop the share, as Back does in a native share target.
4. **No chat yet.** Skip the chooser, and take the share into the new chat.
5. **A reload while the sheet shows.** The share stays in the cache until a pick or a cancel, so the sheet shows again.
6. **Tests.** Unit tests for `share-choice.ts` and the new functions of `shared-items.ts`. The end-to-end test `share-target.spec.ts` covers a pick of "New chat", a pick of a chat, and "Cancel".
7. **Docs.** Update "Share to Eva from Android" in `docs/guide/reference.md`.
