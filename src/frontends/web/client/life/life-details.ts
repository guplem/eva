/** The page of one `Life/` entity: its header, its facts and its text. */
import type { LifeEntity } from "../api/api.ts";
import { factsOf, type Fact, type FactFormat, type FactValue } from "../projects/front-matter-facts.ts";
import { dayOf } from "../../../../shared/case-rules.ts";
import { vaultTextParts, type KnownLifeIds } from "../text/vault-text-links.ts";
import { dayWords } from "./life-days.ts";
import { deadlineOf, idLabel, lifeCardOf, periodType } from "./life-cards.ts";

/** The value with each path of a Life entity as a link to its page. */
function linkedValue(value: FactValue, known: KnownLifeIds): FactValue {
  switch (value.kind) {
    case "text":
      return {
        kind: "text",
        parts: value.parts.flatMap((part) =>
          part.href === undefined
            ? vaultTextParts(part.text, known).map(({ text, href }) => (href === undefined ? { text } : { text, href }))
            : [part],
        ),
      };
    case "list":
      return { kind: "list", items: value.items.map((item) => linkedValue(item, known)) };
    case "map":
      return { kind: "map", facts: value.facts.map((fact) => ({ ...fact, value: linkedValue(fact.value, known) })) };
    case "date":
      // A day, a month or a year reads as on the cards and the steps, so a page has one form of date.
      return dayOf(value.raw) === null ? value : { ...value, text: dayWords(value.raw) };
    default:
      return value;
  }
}

/** The keys that the header, a pill or a list of the entity page shows, so the facts leave them out. */
function shownElsewhere(entity: LifeEntity, key: string): boolean {
  const value = entity.fields[key];
  switch (entity.kind) {
    case "cases":
      // Steps that are not a list show nowhere else, so they stay a fact.
      return (
        (key === "steps" && Array.isArray(value)) || (key === "deadline" && deadlineOf(value, new Date(0)) !== null)
      );
    case "inventory":
      return key === "status" || key === "type";
    case "pets":
      return key === "species" || key === "breed";
    case "periods":
      return key === "type" || key === "kind";
    case "people":
      return false;
  }
}

/** The facts of an entity page: each key that the page shows nowhere else. A path links when `known` holds its entity. */
export function lifeFacts(entity: LifeEntity, format: FactFormat, known: KnownLifeIds = {}): Fact[] {
  const fields = Object.entries(entity.fields).filter(([key]) => !shownElsewhere(entity, key));
  return factsOf([...fields, ["aliases", entity.aliases], ["tags", entity.tags.map((tag) => `#${tag}`)]], format).map(
    (fact) => {
      const value = linkedValue(fact.value, known);
      return fact.key === "ids" && value.kind === "map"
        ? { ...fact, value: { ...value, facts: value.facts.map((id) => ({ ...id, label: idLabel(id.key) })) } }
        : { ...fact, value };
    },
  );
}

export interface LifeHeader {
  readonly title: string;
  /** A short line under the title, such as the type of an item, or null. */
  readonly sub: string | null;
}

/** The title and the sub line of an entity page. An item goes by its model, as on its card. */
export function lifeHeader(entity: LifeEntity, now: Date): LifeHeader {
  const { body } = lifeCardOf(entity, now);
  switch (body.kind) {
    case "inventory":
      return { title: body.model ?? entity.title, sub: body.type };
    case "pets": {
      const sub = [body.species, body.breed].filter((part) => part !== null).join(" · ");
      return { title: entity.title, sub: sub === "" ? null : sub };
    }
    case "periods":
      return { title: entity.title, sub: periodType(entity) };
    default:
      return { title: entity.title, sub: null };
  }
}

/** The text of the main file without a first heading that repeats the title of the page. */
export function bodyWithoutTitle(body: string, title: string): string {
  const match = /^\s*#[ \t]+(.+?)[ \t]*(?:\r?\n|$)\s*/.exec(body);
  return match?.[1] === title ? body.slice(match[0].length) : body;
}
