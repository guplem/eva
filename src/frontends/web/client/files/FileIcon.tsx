/** The icon of a file in a list of the Files page or of a chat message. */
import type { ReactElement } from "react";
import { fileBadgeOf } from "./file-kinds.ts";
import { Icon } from "../ui/icons.tsx";
import { isThingFile } from "../things/thing-form.ts";
import { ThingMark } from "../things/ThingMark.tsx";

/**
 * A file with a known short extension shows it on a small page, in the colour of its type. A Thing shows its state
 * instead. [path] is the vault path, or null for a file that has none.
 */
export function FileIcon({ name, path }: { readonly name: string; readonly path: string | null }): ReactElement {
  if (isThingFile(name)) return <ThingMark path={path} />;
  const badge = fileBadgeOf(name);
  if (badge === null) return <Icon name="file" />;
  return (
    <span className={`files-badge type-${badge.tone}`} aria-hidden="true">
      {badge.label}
    </span>
  );
}
