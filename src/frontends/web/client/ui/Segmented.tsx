/**
 * One choice from a few options, such as the theme or the model (#1314). One track holds the options, and one pill
 * slides to the chosen option. So the options read as one control in which only one is on. A choice where several
 * options can be on keeps its chips (`ChoiceChips` with `multiple`).
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { Icon, type IconName } from "./icons.tsx";

export interface SegmentedChoice<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: IconName;
}

/** Where the pill sits, from the top left corner of the track. */
interface PillPlace {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** True when the options take more than one row, as on a narrow phone. */
  readonly wrapped: boolean;
}

export function Segmented<T extends string>({
  label,
  value,
  choices,
  onChange,
  disabled = false,
  compact = false,
}: {
  /** The name that a screen reader reads for the group, such as "Theme". */
  readonly label: string;
  readonly value: T;
  readonly choices: readonly SegmentedChoice<T>[];
  readonly onChange: (value: T) => void;
  readonly disabled?: boolean;
  /** Shows each option as its icon alone, for a narrow place. The label stays for a screen reader and shows as a tooltip. */
  readonly compact?: boolean;
}): ReactElement {
  const track = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<PillPlace | null>(null);
  const chosen = choices.findIndex((choice) => choice.value === value);
  // Callers build the list on each render. The words of the options, not the array, decide a new measure.
  const optionWords = choices.map((choice) => `${choice.value}\u0000${choice.label}`).join("\n");

  // A layout effect measures before the paint, so the pill never shows at an old place.
  useLayoutEffect(() => {
    const element = track.current;
    if (element === null) return;
    const measure = (): void => {
      const options = [...element.querySelectorAll<HTMLElement>(":scope > button")];
      const option = options[chosen];
      // A hidden track measures as zero. Its first show fires the observer again.
      if (option === undefined || option.offsetWidth === 0) {
        setPlace(null);
        return;
      }
      const top = options[0]?.offsetTop ?? 0;
      const next = {
        x: option.offsetLeft,
        y: option.offsetTop,
        width: option.offsetWidth,
        height: option.offsetHeight,
        wrapped: options.some((each) => each.offsetTop !== top),
      };
      // The same place keeps the old state, so the track does not draw again.
      setPlace((old) =>
        old !== null && (Object.keys(next) as (keyof PillPlace)[]).every((key) => old[key] === next[key]) ? old : next,
      );
    };
    measure();
    // A new width, such as a turned phone or a chosen label that grows, moves the options under the pill.
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [chosen, optionWords]);

  const pill: CSSProperties | undefined =
    place === null
      ? undefined
      : {
          transform: `translate(${String(place.x)}px, ${String(place.y)}px)`,
          width: place.width,
          height: place.height,
        };
  return (
    <div
      className={place?.wrapped === true ? "segmented wrapped" : "segmented"}
      role="group"
      aria-label={label}
      ref={track}
    >
      {pill !== undefined && <span className="segmented-pill" style={pill} aria-hidden="true" />}
      {choices.map((choice) => (
        <button
          key={choice.value}
          // An option in a form must never send the form.
          type="button"
          aria-pressed={choice.value === value}
          data-tooltip={compact ? choice.label : undefined}
          disabled={disabled}
          onClick={() => {
            if (choice.value !== value) onChange(choice.value);
          }}
        >
          {choice.icon !== undefined && <Icon name={choice.icon} />}
          {compact ? <span className="visually-hidden">{choice.label}</span> : choice.label}
        </button>
      ))}
    </div>
  );
}
