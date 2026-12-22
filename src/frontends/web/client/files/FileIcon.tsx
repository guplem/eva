/** The icon of a file in a list of the Files page or of a chat message. */
import type { ReactElement } from "react";
import { fileBadgeOf } from "./file-kinds.ts";
import { Icon } from "../ui/icons.tsx";

/** A file with a known short extension shows it on a small page, in the colour of its type. */
export function FileIcon({ name }: { readonly name: string }): ReactElement {
  const badge = fileBadgeOf(name);
  if (badge === null) return <Icon name="file" />;
  return (
    <span className={`files-badge type-${badge.tone}`} aria-hidden="true">
      {badge.label}
    </span>
  );
}
