import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  effortLevels,
  modelAliases,
  takesEffort,
  type EffortLevel,
  type EngineName,
} from "../../../../shared/engine-port.ts";
import { api } from "../api/api.ts";
import {
  answeredModel,
  engineLock,
  effortLabel,
  effortName,
  engineLabel,
  modelLabel,
  modelNote,
} from "../sessions/conversation-parts.ts";
import { plusMenuHeight } from "./composer-layout.ts";
import { menuMargin } from "../ui/menu-place.ts";
import { useShowError } from "../ui/show-error.ts";
import { Icon } from "../ui/icons.tsx";
import { ButtonSpinner } from "../ui/Loading.tsx";
import { Segmented } from "../ui/Segmented.tsx";
import { MenuItems, type MenuItem } from "../ui/Menu.tsx";
import { useBackLayer } from "../ui/back-layer-hook.ts";
import { useExitFadeRef } from "../ui/exit-fade.ts";
import type { ComposerChat, ChatChoices } from "./chat-choices.ts";

/** The engines of the last read, so a menu that opens again shows its Engine choice at once and does not jump. */
let knownEngines: readonly EngineName[] = [];

/**
 * The engine, model and effort of the chat. A chat with no turn picks the engine here. Afterwards
 * the menu says why it is fixed: a phone has no hover, so a tooltip alone would not reach it. The
 * model changes between turns, with a note on the cost. The effort changes at any time.
 */
export function EngineChip({
  session,
  choices,
  running,
  onChanged,
  trigger = "chip",
  actions = [],
  onOpenChange,
}: {
  readonly session: ComposerChat;
  readonly choices: ChatChoices;
  readonly running: boolean;
  readonly onChanged: () => Promise<void>;
  /** "plus" opens the same menu from the + button of a folded box, with the other settings of the row (#943). */
  readonly trigger?: "chip" | "plus";
  /** The other settings of the row, such as Attach a file and the text actions, above the engine. */
  readonly actions?: readonly MenuItem[];
  readonly onOpenChange?: (open: boolean) => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  useBackLayer(open, () => setOpen(false));
  const tell = useRef(onOpenChange);
  tell.current = onOpenChange;
  useEffect(() => {
    tell.current?.(open);
    // A menu that unmounts open, such as on a send, must not leave the box folded.
    return () => tell.current?.(false);
  }, [open]);
  const [found, setFound] = useState<readonly EngineName[]>(knownEngines);
  const [savingCount, setSaving] = useState(0);
  const saving = savingCount > 0;
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuRef = useExitFadeRef(menu);
  const [menuHeight, setMenuHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!open || trigger !== "plus") return;
    const measure = (): void => {
      // The lower edge of the menu, not the + button: a folded box puts the menu above its row of files.
      const edge = menu.current;
      if (edge === null) return;
      const visibleHeight = window.visualViewport?.height ?? window.innerHeight;
      const roomAbove = edge.getBoundingClientRect().bottom - clipTop(edge) - menuMargin;
      setMenuHeight(plusMenuHeight({ visibleHeight, roomAbove }));
    };
    measure();
    // A phone keyboard that opens or closes moves the box, so the room changes.
    const viewport = window.visualViewport ?? window;
    viewport.addEventListener("resize", measure);
    return () => viewport.removeEventListener("resize", measure);
  }, [open, trigger]);
  const showError = useShowError();
  const lock = engineLock(session, running);
  const note = modelNote(session, running);

  // A locked chat needs the list too: the menu shows every engine turned off, with the reason (#1314).
  useEffect(() => {
    if (!open) return;
    let current = true;
    api
      .setupState()
      .then((state) => {
        knownEngines = state.engines;
        if (current) setFound(state.engines);
      })
      // The menu still offers the chat's own engine.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointer = (event: PointerEvent): void => {
      if (!(event.target instanceof Node) || root.current?.contains(event.target) !== true) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  // Saves that overlap can end in any order, so each save waits for the one before it. The queue
  // lives here, not in the menu: the menu can close and open again during a save.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const choose = (change: () => Promise<unknown>): Promise<boolean> => {
    setSaving((count) => count + 1);
    const saved = queue.current.then(async () => {
      try {
        await change();
        await onChanged();
        return true;
      } catch (caught) {
        showError(caught);
        return false;
      } finally {
        setSaving((count) => count - 1);
      }
    });
    queue.current = saved;
    return saved;
  };

  // The newest effort that the person picked. The slider shows it until the chat's record shows
  // it too, so a save that ends, or a refresh that comes late, never pulls the slider back.
  const [picked, setPicked] = useState<EffortLevel | null>(null);
  const effortSaves = useRef(0);
  // An effort that waits for the save before it. Keys pressed meanwhile change only this level.
  const nextEffort = useRef<EffortLevel | null>(null);
  const pickEffort = (effort: EffortLevel): void => {
    setPicked(effort);
    const queued = nextEffort.current !== null;
    nextEffort.current = effort;
    if (queued) return;
    effortSaves.current += 1;
    void choose(() => {
      const next = nextEffort.current ?? effort;
      nextEffort.current = null;
      return choices.setEffort(next);
    }).then((done) => {
      effortSaves.current -= 1;
      // A failed save leaves the chat's level as it was, and the slider shows it again.
      if (!done && effortSaves.current === 0) setPicked(null);
    });
  };
  useEffect(() => {
    if (effortSaves.current === 0) setPicked(null);
  }, [session.effort]);

  const engines = found.includes(session.engine) ? found : [session.engine, ...found];
  // A model with no effort level, such as Claude Code's Haiku, offers none (#550).
  const effortShown = takesEffort(session.engine, session.modelAlias);
  return (
    <div className="chip-picker" ref={root}>
      {trigger === "plus" ? (
        <button
          className="icon-button composer-plus"
          aria-label="Attach and settings"
          data-tooltip="Attach, text actions, engine, model and effort"
          aria-haspopup="dialog"
          aria-expanded={open}
          // The tap keeps the focus in the text, so a phone keyboard stays open.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => setOpen((isOpen) => !isOpen)}
        >
          <Icon name="plus" />
        </button>
      ) : (
        <button
          className="chip"
          aria-haspopup="dialog"
          aria-expanded={open}
          data-tooltip={
            lock === null
              ? "Pick the engine, the model and the effort"
              : running
                ? "Pick the effort"
                : "Pick the model and the effort"
          }
          onClick={() => setOpen((isOpen) => !isOpen)}
        >
          <Icon name="bolt" />
          {/* One run of text: as flex items of the chip, each part would get the gap of the chip on one side of its dot. */}
          <span>
            <span className="chip-engine">{engineLabel(session.engine)} · </span>
            {modelLabel(session.modelAlias, answeredModel(session.turns, session.modelAlias))}
            {effortShown && <span className="chip-effort"> · {effortLabel(session.effort)}</span>}
          </span>
          <Icon name="down" />
        </button>
      )}
      {open && (
        <div
          className={trigger === "plus" ? "chip-menu composer-menu" : "chip-menu"}
          ref={menuRef}
          style={trigger === "plus" && menuHeight !== null ? { maxHeight: menuHeight } : undefined}
          role="dialog"
          aria-label={trigger === "plus" ? "Attach and settings" : "Engine, model and effort"}
          onPointerDown={(event) => {
            // A tap on a button keeps the focus in the text, so a phone keyboard stays open. The slider still drags.
            if (trigger === "plus" && event.target instanceof Element && event.target.closest("button") !== null)
              event.preventDefault();
          }}
        >
          {actions.length > 0 && (
            <>
              <div className="menu composer-actions" role="group" aria-label="Actions">
                <MenuItems items={actions} divided onChosen={() => setOpen(false)} />
              </div>
              <hr className="menu-divider" />
            </>
          )}
          {/* A locked engine still shows its choice, turned off, with the reason under it. One engine is no choice (#1314). */}
          {engines.length > 1 && (
            <div className="chip-section">
              <span className="chip-group-name">Engine</span>
              <Segmented
                label="Engine"
                value={session.engine}
                choices={engines.map((engine) => ({ value: engine, label: engineLabel(engine) }))}
                disabled={saving || lock !== null}
                onChange={(engine) => void choose(() => choices.setEngine(engine))}
              />
              {lock !== null && <p>{lock}</p>}
            </div>
          )}
          <div className="chip-section">
            <span className="chip-group-name">Model</span>
            <Segmented
              label="Model"
              value={session.modelAlias}
              choices={modelAliases.map((model) => ({ value: model, label: modelLabel(model) }))}
              disabled={saving || running}
              onChange={(model) => void choose(() => choices.setModel(model))}
            />
            {note !== null && <p>{note}</p>}
          </div>
          {effortShown && <EffortSlider effort={picked ?? session.effort} busy={saving} onPick={pickEffort} />}
        </div>
      )}
    </div>
  );
}

/** The top of the nearest part of the page that cuts what passes its edge, such as the scrolling chat. */
function clipTop(element: HTMLElement): number {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflow !== "visible") return Math.max(0, parent.getBoundingClientRect().top);
  }
  return 0;
}

/**
 * The effort levels have an order, so one slider shows them. The name follows each move, but the
 * chat takes the level only on the native `change` event: on release, or on each key press. So a
 * drag sends one request, not one for each stop.
 */
function EffortSlider({
  effort,
  busy,
  onPick,
}: {
  readonly effort: EffortLevel;
  readonly busy: boolean;
  readonly onPick: (effort: EffortLevel) => void;
}): ReactElement {
  // The level under the finger during a drag, before the chat takes it.
  const [dragged, setDragged] = useState<EffortLevel | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    const slider = input.current;
    if (slider === null) return;
    const onChange = (): void => {
      const picked = effortLevels[slider.valueAsNumber];
      setDragged(null);
      if (picked !== undefined) pick.current(picked);
    };
    slider.addEventListener("change", onChange);
    return () => slider.removeEventListener("change", onChange);
  }, []);

  const shown = dragged ?? effort;
  const index = effortLevels.indexOf(shown);
  return (
    <div className="chip-group" role="group" aria-label="Effort" aria-busy={busy}>
      <span className="chip-group-name">Effort</span>
      {/* The slider is never disabled while it saves: a disabled slider drops the drag and the focus. */}
      <input
        ref={input}
        className="range-slider"
        type="range"
        min={0}
        max={effortLevels.length - 1}
        step={1}
        value={index}
        aria-label="Effort"
        aria-valuetext={effortName(shown)}
        style={{ "--share": index / (effortLevels.length - 1) } as CSSProperties}
        onChange={(event) => setDragged(effortLevels[event.target.valueAsNumber] ?? null)}
      />
      {/* The slider already gives its name to a screen reader. */}
      <span className="effort-name" aria-hidden="true">
        {busy && <ButtonSpinner />}
        {effortName(shown)}
      </span>
    </div>
  );
}
