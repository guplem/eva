import { createRoot } from "react-dom/client";
import { api } from "./api/api.ts";
import { App } from "./app/App.tsx";
import { applyAppearance, readAppearance } from "./ui/appearance.ts";
import { startCues } from "./ui/cues.ts";
import { watchKeyboard } from "./ui/keyboard-watch.ts";
import { watchLeaving } from "./ui/leave-guard.ts";
import { watchLayers } from "./ui/back-layers.ts";
import { logInWithLink, loginLinkOf } from "./devices/login-link.ts";
import { watchScrollPills } from "./ui/scroll-pill-watch.ts";
import { sameSettingsPage } from "./settings/settings-routes.ts";
import { watchSheetDrags } from "./ui/sheet-drag-watch.ts";
import { framePolicy } from "./widgets/widget-frames.ts";
import { sharedQuery } from "../share-target.ts";
import { assistantChatAddressOf, newChatPageId } from "./app/navigation.ts";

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
watchScrollPills(window);
openShare();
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
 * The service worker opens the page with this query after a share from the Android share menu (#1300). The New chat
 * page asks where the share goes once the person is logged in (#1391).
 */
function openShare(): void {
  const address = new URL(window.location.href);
  if (!address.searchParams.has(sharedQuery)) return;
  // A clean address, so a bookmark or a reload never carries the query. The page of the share takes the place of the
  // entry, so the chat that gets the share takes it in turn, and Back leaves Eva as in a native app (#1391).
  address.searchParams.delete(sharedQuery);
  address.hash = assistantChatAddressOf(newChatPageId);
  window.history.replaceState(window.history.state, "", address.pathname + address.search + address.hash);
}

// The service worker shows Eva's alerts while the app is closed. A browser without one still runs the page.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}
