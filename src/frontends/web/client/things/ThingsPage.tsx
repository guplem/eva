/**
 * The page of every Thing (#1440): the search page of the original app. A text, filters in sections and two sorts,
 * also for the Things with no project and no case. The filters and the sort stay as the person left them. A project's
 * Things card opens the page with only its place. A phone shows the filters in a sheet, as the original does.
 */
import { useDeferredValue, useEffect, useMemo, useState, type ReactElement } from "react";
import type { SearchCard, ThingSearchAnswer } from "../../../../core/things/thing-requests.ts";
import {
  placeFilterOf,
  placeLabel,
  searchFilterGroups,
  searchThings,
  type SearchPlace,
  type SearchSort,
} from "../../../../core/things/thing-search.ts";
import { api } from "../api/api.ts";
import { replaceAddress } from "../ui/back-layers.ts";
import { useIsPhone } from "../sessions/ChatHeader.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { fileAddressOf } from "../files/file-paths.ts";
import { Icon } from "../ui/icons.tsx";
import { ListSkeleton } from "../ui/Loading.tsx";
import { destinationOf, thingsAddressOf, thingsPlaceOf } from "../app/navigation.ts";
import { Segmented } from "../ui/Segmented.tsx";
import { ChoiceChips } from "../settings/SettingsParts.tsx";
import { daysLeftWords } from "./thing-form.ts";
import { BrokenThings, NewThingForm, ThingRow } from "./ThingList.tsx";
import { followSessionOf, onThingsChanged } from "./things-changes.ts";
import {
  defaultSearchChoice,
  placeChoice,
  readSearchChoice,
  saveSearchChoice,
  type StoredSearchChoice,
} from "./things-search-choice.ts";

const placePrefix = placeFilterOf("");

const sortChoices = [
  { value: "priority", label: "Priority", icon: "star" },
  { value: "updated", label: "Last change", icon: "clock" },
] as const;

/** The choice that the address asks for: only one place, or the choice that the person left. */
function choiceOfAddress(hash: string): StoredSearchChoice {
  const stored = readSearchChoice();
  const place = thingsPlaceOf(hash);
  return place === null ? stored : placeChoice(place, stored.sort);
}

export function ThingsPage(): ReactElement {
  const [answer, setAnswer] = useState<ThingSearchAnswer | "failed" | null>(null);
  const [version, setVersion] = useState(0);
  const [choice, setChoice] = useState(() => choiceOfAddress(window.location.hash));
  const [text, setText] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const isPhone = useIsPhone();

  // A place in the address becomes the saved choice, and the address the plain one, so Back from a Thing keeps it.
  useEffect(() => {
    const apply = (): void => {
      const hash = window.location.hash;
      if (destinationOf(hash) !== "things" || thingsPlaceOf(hash) === null) return;
      const chosen = choiceOfAddress(hash);
      setChoice(chosen);
      saveSearchChoice(chosen);
      replaceAddress(thingsAddressOf(null));
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, []);

  useEffect(() => {
    let isCurrent = true;
    api.allThings().then(
      (found) => {
        if (isCurrent) {
          setAnswer(found);
          followSessionOf(found.things);
        }
      },
      () => {
        if (isCurrent) setAnswer("failed");
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [version]);
  // A change from a chat, `eva things` or another page (#1426). The list stays until the new one comes.
  useEffect(() => onThingsChanged(() => setVersion((value) => value + 1)), []);

  const change = (next: StoredSearchChoice): void => {
    setChoice(next);
    saveSearchChoice(next);
  };
  const loaded = typeof answer === "object" && answer !== null ? answer : null;
  // A chosen place keeps its chip with no Thing in it yet, such as a new project that opens the page.
  const offered = useMemo(() => {
    if (loaded === null) return null;
    const known = new Set(loaded.places.map((place) => place.folder));
    const chosenPlaces = choice.filters
      .filter((id) => id.startsWith(placePrefix) && !known.has(id.slice(placePrefix.length)))
      .map((id) => id.slice(placePrefix.length))
      .map((folder) => ({ folder, label: placeLabel(folder, loaded.ownFolder) }));
    return { places: [...loaded.places, ...chosenPlaces], needs: loaded.needs };
  }, [loaded, choice.filters]);
  // The similarity search reads every Thing at each key (#1450), so the box answers first and the list follows.
  const searchedText = useDeferredValue(text);
  const result = useMemo(
    () =>
      loaded === null || offered === null
        ? null
        : searchThings(loaded.things, { ...choice, text: searchedText }, offered),
    [loaded, offered, choice, searchedText],
  );
  const searching = searchedText.trim() !== "";

  const filters =
    offered === null || result === null ? null : (
      <ThingFilters
        offered={offered}
        choice={choice}
        counts={result.counts}
        onChange={change}
        onReset={() => change({ ...defaultSearchChoice, sort: choice.sort })}
      />
    );

  return (
    <div className="main life-view">
      <div className="main-header">
        <div className="header-text">
          <h1>Things</h1>
          <div className="sub">
            {result === null
              ? "Every Thing, also the ones with no project or case."
              : shownWords(result.shown.length, loaded?.things.length ?? 0)}
          </div>
        </div>
      </div>
      <div className="life-page things-page">
        <div className="life-tools things-tools">
          <input
            className="project-search life-search"
            type="search"
            aria-label="Search the Things"
            placeholder="Search the Things"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Segmented<SearchSort>
            label="Sort by"
            value={choice.sort}
            choices={sortChoices}
            // A text search shows the best match first, so the sort waits, as in the original.
            disabled={searching}
            onChange={(sort) => change({ ...choice, sort })}
          />
          {isPhone && (
            <button type="button" className="ghost things-filters-button" onClick={() => setFiltersOpen(true)}>
              <Icon name="menu" /> Filters <span className="pill">{result?.chosen ?? 0}</span>
            </button>
          )}
        </div>
        {searching && <p className="field-hint things-sort-hint">The best match shows first while you search.</p>}
        <div className="things-search-layout">
          {!isPhone && filters !== null && (
            <aside className="card things-filters" aria-label="Filters">
              {filters}
            </aside>
          )}
          <section className="card things-card things-results" aria-label="Every Thing">
            {answer === null && <ListSkeleton label="Loading the Things…" rows={5} />}
            {answer === "failed" && (
              <div className="callout danger" role="alert">
                Eva could not read the Things.{" "}
                <button
                  onClick={() => {
                    setAnswer(null);
                    setVersion((value) => value + 1);
                  }}
                >
                  Try again
                </button>
              </div>
            )}
            {result !== null && result.shown.length === 0 && (
              <div className="empty life-none" role="status">
                <span>
                  {searching
                    ? `No Thing matches “${searchedText.trim()}” with these filters.`
                    : "No Thing fits these filters."}
                </span>
                <button className="ghost" onClick={() => change({ ...defaultSearchChoice, sort: choice.sort })}>
                  Reset the filters
                </button>
              </div>
            )}
            {result !== null && result.shown.length > 0 && (
              <ul className="things-list">
                {result.shown.map((thing) => (
                  <ThingRow key={thing.path} thing={thing} href={fileAddressOf(thing.path)} facts={factsOf(thing)} />
                ))}
              </ul>
            )}
            {loaded !== null && loaded.broken.length > 0 && <BrokenThings broken={loaded.broken} linked />}
            {/* A Thing of this page has no project and no case, so it goes to the person's own folder. */}
            {loaded !== null && <NewThingForm place={{ folder: loaded.ownFolder }} />}
          </section>
        </div>
      </div>
      {isPhone && filtersOpen && filters !== null && (
        <Dialog label="Filters" onClose={() => setFiltersOpen(false)} scrimCloses>
          <h2>Filters</h2>
          {filters}
        </Dialog>
      )}
    </div>
  );
}

function shownWords(shown: number, all: number): string {
  const things = (count: number): string => (count === 1 ? "1 Thing" : `${String(count)} Things`);
  return shown === all ? `${things(all)}, every one shown.` : `${things(shown)} shown of ${String(all)}.`;
}

/** The place of the Thing, and the days left to its finish. */
function factsOf(thing: SearchCard): string[] {
  return [thing.place, ...(thing.daysLeft === null ? [] : [daysLeftWords(thing.daysLeft)])];
}

function ThingFilters({
  offered,
  choice,
  counts,
  onChange,
  onReset,
}: {
  readonly offered: { readonly places: readonly SearchPlace[]; readonly needs: readonly string[] };
  readonly choice: StoredSearchChoice;
  readonly counts: ReadonlyMap<string, number>;
  readonly onChange: (choice: StoredSearchChoice) => void;
  readonly onReset: () => void;
}): ReactElement {
  const groups = searchFilterGroups(offered).filter((group) => group.filters.length > 0);
  return (
    <div className="things-filter-groups">
      {groups.map((group) => {
        const ids = group.filters.map((filter) => filter.id);
        return (
          <ChoiceChips
            key={group.label}
            label={group.label}
            multiple
            value={choice.filters.filter((id) => ids.includes(id))}
            choices={group.filters.map((filter) => ({
              value: filter.id,
              label: filter.label,
              count: counts.get(filter.id) ?? 0,
            }))}
            onChange={(chosen) =>
              onChange({ ...choice, filters: [...choice.filters.filter((id) => !ids.includes(id)), ...chosen] })
            }
          />
        );
      })}
      <div className="button-row">
        <button type="button" className="ghost" onClick={onReset}>
          <Icon name="restart" /> Reset the filters
        </button>
      </div>
    </div>
  );
}
