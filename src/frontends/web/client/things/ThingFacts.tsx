/**
 * The page of a Thing to read (#1570): its description, then each field that has a value, in words. The title, the
 * state and the actions come before it, in `ThingView.tsx`. A field with no value takes no space, but "When" and
 * "How often" always show: "At any time" and "Once" also say something.
 */
import type { ReactElement, ReactNode } from "react";
import type { ThingDetails } from "../../../../core/things/thing-requests.ts";
import { fileAddressOf } from "../text/file-paths.ts";
import { MarkdownBody } from "../text/MarkdownBody.tsx";
import { toWebHtml } from "../text/web-format.ts";
import { displayFormat } from "../ui/display-format.ts";
import { Icon } from "../ui/icons.tsx";
import {
  durationWords,
  finishWords,
  firstWords,
  frequencyWords,
  importanceWords,
  momentWords,
  newestFirst,
  whenWords,
} from "./thing-words.ts";

/** The newest completions that show. The form holds every one. */
const shownCompletions = 5;

export function ThingFacts({ details }: { readonly details: ThingDetails }): ReactElement {
  const { thing } = details;
  const { clock } = displayFormat();
  const finish = finishWords(thing, { now: new Date(), zone: details.zone, clock });
  const completions = newestFirst(thing.completionDates);
  const older = completions.length - shownCompletions;
  return (
    <>
      {thing.description !== null && thing.description.trim() !== "" && (
        <MarkdownBody
          html={toWebHtml(thing.description, { vaultLinks: true })}
          className="answer-body thing-description"
        />
      )}
      <dl className="thing-facts">
        <Fact label="When">
          {whenWords(thing, clock).map((line, index) => (
            <span key={index}>{line}</span>
          ))}
        </Fact>
        {finish !== null && (
          <Fact label={finish.label}>
            <span>{finish.date}</span>
            {finish.left !== null && (
              <span className={finish.late ? "thing-fact-note late" : "thing-fact-note"}>
                {finish.late && <Icon name="alert" />} {finish.left}
              </span>
            )}
          </Fact>
        )}
        <Fact label="Takes">{durationWords(thing)}</Fact>
        <Fact label="Importance">{importanceWords(thing)}</Fact>
        <Fact label="How often">{frequencyWords(thing)}</Fact>
        {thing.lastRejection !== null && <Fact label="Last rejected">{momentWords(thing.lastRejection, clock)}</Fact>}
      </dl>
      {thing.needs.length > 0 && (
        <Part title="Needs">
          <ul className="thing-chips">
            {thing.needs.map((need) => {
              const unmet = thing.unmetNeeds.includes(need);
              return (
                <li key={need} className={unmet ? "pill warn" : "pill idle"}>
                  {unmet ? `${need}: not met now` : need}
                </li>
              );
            })}
          </ul>
        </Part>
      )}
      {thing.dependencies.length > 0 && (
        <Part title="Done first">
          <ul className="thing-first">
            {thing.dependencies.map((dependency, index) => {
              const state = firstWords(dependency);
              const name = dependency.name ?? dependency.path?.split("/").pop() ?? dependency.thingId;
              return (
                <li key={index}>
                  {dependency.path === null ? (
                    <span className="things-name">{name}</span>
                  ) : (
                    <a className="things-name" href={fileAddressOf(dependency.path)}>
                      {name}
                    </a>
                  )}
                  <span className={`pill dot ${state.tone}`}>{state.text}</span>
                </li>
              );
            })}
          </ul>
        </Part>
      )}
      {completions.length > 0 && (
        <Part title={completions.length === 1 ? "Done once" : `Done ${String(completions.length)} times`}>
          <ul className="thing-done">
            {completions.slice(0, shownCompletions).map((date, index) => (
              <li key={index}>
                <Icon name="check" /> {momentWords(date, clock)}
              </li>
            ))}
          </ul>
          {older > 0 && <p className="things-why">And {older} before. Choose Form to see them all.</p>}
        </Part>
      )}
    </>
  );
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }): ReactElement {
  return (
    <div className="thing-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Part({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactElement {
  return (
    <section className="thing-part" aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}
