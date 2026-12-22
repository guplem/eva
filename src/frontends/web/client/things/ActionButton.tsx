import type { ReactElement } from "react";
import { Icon, type IconName } from "../ui/icons.tsx";
import { ButtonSpinner } from "../ui/Loading.tsx";

/** A button of one action of a Thing: a spinner while it runs, and every action off meanwhile. */
export function ActionButton({
  name,
  busy,
  icon,
  className,
  onClick,
  children,
}: {
  readonly name: string;
  readonly busy: string | null;
  readonly icon: IconName;
  readonly className?: string;
  readonly onClick: () => Promise<boolean>;
  readonly children: string;
}): ReactElement {
  return (
    <button
      type="button"
      className={className}
      disabled={busy !== null}
      aria-busy={busy === name}
      onClick={() => void onClick()}
    >
      {busy === name ? <ButtonSpinner /> : <Icon name={icon} />} {children}
    </button>
  );
}
