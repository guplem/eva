import type { Thing } from "./thing.ts";

/**
 * A set of Things with Dart's semantics: two Things with equal fields are one item, and the items keep the order in
 * which they came in. The prioritization of the original works on such sets, and its answers depend on that order.
 */
export class ThingSet implements Iterable<Thing> {
  readonly #items = new Map<string, Thing>();

  constructor(things: Iterable<Thing> = []) {
    for (const thing of things) this.add(thing);
  }

  /** Adds [thing] at the end. An equal Thing already in the set stays where it is, as in Dart. */
  add(thing: Thing): boolean {
    if (this.#items.has(thing.key)) return false;
    this.#items.set(thing.key, thing);
    return true;
  }

  remove(thing: Thing): boolean {
    return this.#items.delete(thing.key);
  }

  has(thing: Thing): boolean {
    return this.#items.has(thing.key);
  }

  get size(): number {
    return this.#items.size;
  }

  /** The items of this set that [other] does not hold, in the order of this set. */
  difference(other: ThingSet): ThingSet {
    return new ThingSet([...this].filter((thing) => !other.has(thing)));
  }

  filter(keep: (thing: Thing) => boolean): ThingSet {
    return new ThingSet([...this].filter(keep));
  }

  [Symbol.iterator](): Iterator<Thing> {
    return this.#items.values();
  }
}
