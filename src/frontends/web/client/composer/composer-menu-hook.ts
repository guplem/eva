import { useEffect, useState } from "react";
import { api, type ComposerMenuItems } from "../api/api.ts";

const noMenuItems: ComposerMenuItems = { textActions: [], savedPrompts: [] };

/** The vault's text actions and saved prompts. Without a vault, or on a failed read, the menu has none. */
export function useComposerMenu(): ComposerMenuItems {
  const [items, setItems] = useState<ComposerMenuItems>(noMenuItems);
  useEffect(() => {
    let current = true;
    api
      .composerMenu()
      .then((loaded) => {
        if (current) setItems(loaded);
      })
      // The box works without the menu, so a failed read only hides the button.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);
  return items;
}
