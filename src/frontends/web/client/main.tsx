import { createRoot } from "react-dom/client";
import { api } from "./api.ts";
import { App } from "./App.tsx";
import { applyAppearance, readAppearance } from "./appearance.ts";
import { startCues } from "./cues.ts";
import { watchKeyboard } from "./keyboard-watch.ts";
import { watchLeaving } from "./leave-guard.ts";
import { watchLayers } from "./back-layers.ts";
import { logInWithLink, loginLinkOf } from "./login-link.ts";
import { sameSettingsPage } from "./settings-routes.ts";
import { watchSheetDrags } from "./sheet-drag-watch.ts";
import { framePolicy } from "./widget-frames.ts";
import { sharedQuery } from "../share-target.ts";
import { fillNewChat, newChatTextKey } from "./new-chat-text.ts";
import { pendingFiles } from "./pending-files.ts";
import { takeSharedItems } from "./shared-items.ts";
import { textAfterTyped } from "./widget-asks.ts";

// Before the first render, so the page never flashes the other theme.
applyAppearance(readAppearance());
// Before any frame loads. A policy in a meta tag holds the host of this page, which a static file cannot know.
const frames = document.createElement("meta");
frames.httpEquiv = "Content-Security-Policy";
frames.content = framePolicy(window.location.origin);
document.head.append(frames);
startCues();

const link = loginLinkOf(window.location.hash);
// Out of the address at once, so the history, a bookmark or a shared address never keeps the secret.
if (link !== null) window.history.replaceState(null, "", link.address);
// After the address is clean, so the place of the first entry stays. Before the first render,
// so its listener runs before the listeners of the views.
watchLeaving(window, (oldURL, newURL) => sameSettingsPage(new URL(oldURL).hash, new URL(newURL).hash));
watchLayers(window);
watchSheetDrags(window);
watchKeyboard(window);
takeShare();
const loginNotice =
  link === null
    ? Promise.resolve(null)
    : logInWithLink(link.secret, {
        isLoggedIn: () =>
          api.status().then(
            () => true,
            () => false,
          ),
        redeem: api.redeemLoginLink,
      });
void loginNotice.then((notice) => {
  const root = document.getElementById("root");
  if (root !== null) createRoot(root).render(<App loginNotice={notice} />);
});

/**
 * The service worker opens the page with this query after a share from the Android share menu (#1300). The text goes
 * after the typed text of a new chat, and the files wait for its message box. Eva sends nothing.
 */
function takeShare(): void {
  const address = new URL(window.location.href);
  if (!address.searchParams.has(sharedQuery)) return;
  // Out of the address, so a reload does not take the share again.
  address.searchParams.delete(sharedQuery);
  window.history.replaceState(window.history.state, "", address.pathname + address.search + address.hash);
  if (!("caches" in window)) return;
  void takeSharedItems(window.caches).then((items) => {
    if (items === null) return;
    pendingFiles.offer(newChatTextKey, items.files);
    fillNewChat((typed) => (items.text === "" ? typed : textAfterTyped(typed, items.text)));
  });
}

// The service worker shows Eva's alerts while the app is closed. A browser without one still runs the page.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}
