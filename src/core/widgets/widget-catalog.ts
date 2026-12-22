import { EvaError } from "../../shared/errors.ts";
import type { Project } from "../projects/project-catalog.ts";
import type { BaseWidget } from "./base-widgets.ts";
import { widgetAddress, type WidgetAddress } from "./widget-address.ts";
import { readWidgetList, writeWidgetList, type WidgetEntry } from "./widget-list.ts";

export interface WidgetCatalogOptions {
  readonly vaultPath: string;
  readonly projects: () => readonly Project[];
  /** The widgets that ship with Eva. */
  readonly baseWidgets: readonly BaseWidget[];
}

/** Which widgets the person can turn on: the vault list, the widget projects and the base widgets. */
export class WidgetCatalog {
  private readonly options: WidgetCatalogOptions;
  /** Each base widget by its id: its address, and the name that shows before Eva reads its manifest. */
  private readonly base: ReadonlyMap<string, { readonly address: WidgetAddress; readonly name: string }>;

  constructor(options: WidgetCatalogOptions) {
    this.options = options;
    this.base = new Map(
      options.baseWidgets.flatMap(({ url, name }) => {
        const address = widgetAddress(url);
        return address === null ? [] : [[address.id, { address, name }] as const];
      }),
    );
  }

  isBase(id: string): boolean {
    return this.base.has(id);
  }

  known(id: string): WidgetAddress {
    const found = this.allAddresses(readWidgetList(this.options.vaultPath)).find(({ address }) => address.id === id);
    if (found === undefined) throw new EvaError("widget_not_found", "No widget of the list has this id.");
    return found.address;
  }

  allAddresses(entries: readonly WidgetEntry[]): { address: WidgetAddress; entry: WidgetEntry | null }[] {
    const seen = new Set<string>();
    const all: { address: WidgetAddress; entry: WidgetEntry | null }[] = [];
    const add = (address: WidgetAddress | null, entry: WidgetEntry | null): void => {
      if (address === null || seen.has(address.id)) return;
      seen.add(address.id);
      all.push({ address, entry });
    };
    for (const entry of entries) add(widgetAddress(entry.repository), entry);
    for (const address of [...this.projectAddresses(), ...[...this.base.values()].map((widget) => widget.address)]) {
      add(address, null);
    }
    return all;
  }

  /** Each repository of the widget type in the person's projects (#681). */
  projectAddresses(): WidgetAddress[] {
    return this.options.projects().flatMap((project) =>
      project.frontMatter.repos.flatMap((url) => {
        const address = project.frontMatter.repoTypes[url] === "widget" ? widgetAddress(url) : null;
        return address === null ? [] : [address];
      }),
    );
  }

  /** The name of a widget before Eva reads its manifest: a base widget's own name, else its repository's. */
  fallbackName(address: WidgetAddress): string {
    return this.base.get(address.id)?.name ?? address.name;
  }

  saveEntry(address: WidgetAddress, change: Pick<WidgetEntry, "enabled" | "inputs">): void {
    const entries = readWidgetList(this.options.vaultPath);
    const index = entries.findIndex((entry) => entry.id === address.id);
    const next: WidgetEntry = { id: address.id, repository: address.url, ...change };
    writeWidgetList(
      this.options.vaultPath,
      index === -1 ? this.withNewEntry(entries, next) : entries.map((entry, at) => (at === index ? next : entry)),
    );
  }

  /**
   * Adds an entry at the end, or a base widget before the first listed base widget that comes after it.
   * So the grid shows the base widgets in the order of `baseWidgets`, whatever order the person turns them on.
   */
  private withNewEntry(entries: readonly WidgetEntry[], next: WidgetEntry): WidgetEntry[] {
    const order = [...this.base.keys()];
    const place = order.indexOf(next.id);
    const before =
      place === -1
        ? -1
        : entries.findIndex((entry) => {
            const other = order.indexOf(entry.id);
            return other > place;
          });
    return before === -1 ? [...entries, next] : [...entries.slice(0, before), next, ...entries.slice(before)];
  }
}
