/**
 * The home page that Eva's face opens (#761): the greeting, the Things session (#1413), the widgets, and a message box
 * that starts a new chat.
 * It is a page of its own, apart from the New chat page of Chats (#1037).
 */
import { useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import type { ChatBlocker, SessionRecord } from "../api/api.ts";
import { Icon } from "../ui/icons.tsx";
import { MenuButton } from "../ui/Menu.tsx";
import { menuDestinations, navChoice, onNavChoiceChange } from "./nav-choice.ts";
import type { NavVisorState } from "../visor/nav-visor.ts";
import type { Destination } from "./navigation.ts";
import { NewChatDraft } from "../new-chat/NewChatDraft.tsx";
import { ThingsSessionCard, useThingsSession } from "../things/ThingsSessionCard.tsx";
import { useWidgetFrames } from "../widgets/WidgetGrid.tsx";

interface HomePageProps {
  readonly blocker: ChatBlocker | null;
  readonly voiceNotes: boolean;
  readonly isPhone: boolean;
  /** The bell and, on a phone, the gear. */
  readonly buttons: ReactNode;
  /** The state of the nav visor, which the greeting shows and says (#1178). */
  readonly status: NavVisorState;
  readonly onOpen: (destination: Destination) => void;
  /** Opens the chat that the first message made. */
  readonly onStarted: (chat: SessionRecord, isOpen: () => boolean) => Promise<void>;
}

export function HomePage({
  blocker,
  voiceNotes,
  isPhone,
  buttons,
  status,
  onOpen,
  onStarted,
}: HomePageProps): ReactElement {
  // The setup step and the greeting both show the widgets, so the page asks for them once.
  const widgets = useWidgetFrames();
  const session = useThingsSession();
  return (
    <main className="main">
      <NewChatDraft
        page={{
          kind: "home",
          widgets,
          // A computer's rail shows every page by default, so only a phone needs the menu (#1037).
          menu: isPhone ? <PagesMenu onOpen={onOpen} /> : null,
          buttons,
          status,
          // The session is a file of the vault, so it shows with every blocker but the missing vault (#1413).
          session: blocker === "vault" ? null : <ThingsSessionCard session={session} />,
        }}
        blocker={blocker}
        voiceNotes={voiceNotes}
        onStarted={onStarted}
      />
    </main>
  );
}

/** The ☰ menu of a phone's home page: every page, also the pages that the tab bar hides, such as Eva's work. */
function PagesMenu({ onOpen }: { readonly onOpen: (destination: Destination) => void }): ReactElement {
  const choice = useSyncExternalStore(onNavChoiceChange, navChoice);
  const items = menuDestinations(choice).map((destination) => ({
    label: destination.label,
    icon: destination.icon,
    onChoose: () => onOpen(destination.id),
  }));
  return (
    <MenuButton items={items} label="Pages" className="icon-button pages-menu-button" name="All pages" fromStart>
      <Icon name="menu" />
    </MenuButton>
  );
}
