/**
 * The widgets of the home page (#691): the list of the settings, the review and the approval of
 * a widget, the tokens of the grid, and the answers of the widget routes.
 *
 * Three rules keep the person's data safe. A widget runs no code before the person approves one
 * commit. Each request checks the approved record on this computer, never the vault. And each
 * request also checks the vault entry, so an agent that turns a widget off or changes its folder
 * stops it at once.
 */
import { EvaError } from "../../shared/errors.ts";
import { noCalendar, type CalendarSource } from "../google/google-calendar.ts";
import { noTasks, type TasksSource } from "../google/google-tasks.ts";
import type { Project } from "../projects/project-catalog.ts";
import type { LastLocation } from "../vault/about-me.ts";
import type { BaseWidget } from "./base-widgets.ts";
import type { DataFormatRecord } from "./data-format-writer.ts";
import { widgetAddress } from "./widget-address.ts";
import { matches, type ApprovedPath, type WidgetApprovals } from "./widget-approvals.ts";
import { WidgetCatalog } from "./widget-catalog.ts";
import { grantChange } from "./widget-changes.ts";
import type { WidgetManifest } from "./widget-contract.ts";
import type { WidgetCopies } from "./widget-copies.ts";
import type { WidgetAnswer } from "./widget-data.ts";
import { createDefaultFolder, defaultPlace, type DefaultPlace } from "./widget-defaults.ts";
import { conflictText, schemasAt, writeConflict } from "./widget-format-conflicts.ts";
import { WidgetFormats } from "./widget-formats.ts";
import { WidgetFrames, type WidgetFrame } from "./widget-frames.ts";
import { checkHost } from "./widget-hosts.ts";
import { WidgetInstalls } from "./widget-installs.ts";
import { layoutForms, type LayoutChange, type WidgetLayout } from "./widget-layout.ts";
import { readWidgetList, writeWidgetList, type WidgetInputValue } from "./widget-list.ts";
import type { WidgetTheme } from "./widget-policy.ts";
import {
  PreviewGrants,
  WidgetPreviews,
  type PreviewMode,
  type PreviewPlace,
  type WidgetPreview,
} from "./widget-previews.ts";
import { answerWidgetRequest } from "./widget-requests.ts";
import { WidgetReviews, type WidgetReview } from "./widget-reviews.ts";
import { removeWidgetState } from "./widget-state.ts";
import { WidgetUpdateChecks, type WidgetUpdateSeams, type WidgetUpdateView } from "./widget-update-checks.ts";
import { checkValues } from "./widget-values.ts";

export type { WidgetFrame } from "./widget-frames.ts";
export type { WidgetReview } from "./widget-reviews.ts";

export interface WidgetsOptions {
  readonly vaultPath: string;
  readonly approvals: WidgetApprovals;
  readonly copies: WidgetCopies;
  readonly projects: () => readonly Project[];
  /** The widgets that ship with Eva. */
  readonly baseWidgets: readonly BaseWidget[];
  /** The newest location that Eva knows, or null. */
  readonly location: () => LastLocation | null;
  /** Runs a vault write between two sync steps. */
  readonly exclusive: <Result>(work: () => Result) => Promise<Result>;
  readonly redact: (text: string) => string;
  readonly now: () => Date;
  /** The person's Google Calendar (#778). Without it, the calendar paths answer null, as with no Google login. */
  readonly calendar?: CalendarSource;
  /** The person's Google Tasks (#1102). Without it, the tasks paths answer null, as with no Google login. */
  readonly tasks?: TasksSource;
  /** The data formats (#692). Without them, this Eva writes no `DATA_FORMAT.md`. */
  readonly formats?: {
    readonly record: DataFormatRecord;
    /** Only the hub writes the files. */
    readonly isHub: () => boolean;
    /** Tells the person once that Eva wrote over an edit of these files. */
    readonly notify: (edited: readonly string[]) => void;
    readonly log: (reason: string) => void;
    /** True while an Assistant chat or a chat in a project folder runs a turn in the vault. */
    readonly vaultBusy: () => boolean;
  };
  /** What the person approved for the preview of each clone (#693). Without it, only until a restart. */
  readonly previewGrants?: PreviewGrants;
  /** The updates (#693). Without them, this Eva checks no update. */
  readonly updates?: WidgetUpdateSeams;
}

export type WidgetSource = "list" | "project" | "base";

/** One widget of the settings list. */
export interface WidgetItem {
  readonly id: string;
  readonly repository: string;
  readonly owner: string;
  /** The name of the widget: the manifest's, or the repository's before a review. */
  readonly name: string;
  readonly sources: readonly WidgetSource[];
  /** "approve": on in the vault, with no matching approval on this computer. */
  readonly state: "off" | "on" | "approve";
  readonly size: WidgetManifest["size"] | null;
  /** The saved place and size on the home grid, for each form. */
  readonly layout: WidgetLayout;
  /** The manifest problems of the last review, or an empty list when it was fine. Null before a review. */
  readonly problems: readonly string[] | null;
  /** The update that waits for the person on this computer, or null. */
  readonly update: WidgetUpdateView | null;
  /** Why the last update check of this widget failed, or null. */
  readonly checkProblem: string | null;
}

/** The widgets of the home page. Each part owns one subject, and this class joins them. */
export class Widgets {
  private readonly options: WidgetsOptions;
  private readonly catalog: WidgetCatalog;
  private readonly reviews: WidgetReviews;
  private readonly installs: WidgetInstalls;
  private readonly gridFrames: WidgetFrames;
  private readonly updateChecks: WidgetUpdateChecks;
  /** The data formats of the approved widgets: the prompt lines and the checks read them. */
  readonly formats: WidgetFormats;

  private readonly previews: WidgetPreviews;

  constructor(options: WidgetsOptions) {
    this.options = options;
    const { vaultPath, approvals, copies, redact, now } = options;
    this.catalog = new WidgetCatalog(options);
    const catalog = this.catalog;
    this.reviews = new WidgetReviews({ vaultPath, approvals, copies, catalog, redact, now });
    this.installs = new WidgetInstalls({ approvals, copies });
    this.gridFrames = new WidgetFrames({ vaultPath, approvals, catalog, redact, now });
    this.formats = new WidgetFormats({
      vaultPath: options.vaultPath,
      approvals: options.approvals,
      copies: options.copies,
      exclusive: options.exclusive,
      record: options.formats?.record ?? null,
      isHub: options.formats?.isHub ?? (() => false),
      notify: options.formats?.notify ?? (() => undefined),
    });
    this.previews = new WidgetPreviews({
      vaultPath: options.vaultPath,
      approvals: options.approvals,
      copies: options.copies,
      grants: options.previewGrants ?? new PreviewGrants(null),
      projects: options.projects,
      location: options.location,
      calendar: options.calendar ?? noCalendar,
      tasks: options.tasks ?? noTasks,
      exclusive: options.exclusive,
      redact: options.redact,
      now: options.now,
      wrote: (path) => this.formats.wrote(path),
      formatConflict: (id, manifest, paths, schemas) => writeConflict(this.formats, id, manifest, paths, schemas),
    });

    this.updateChecks = new WidgetUpdateChecks({
      vaultPath,
      approvals,
      copies,
      catalog,
      reviews: this.reviews,
      installs: this.installs,
      formats: this.formats,
      updates: options.updates,
      redact,
      now,
      revoke: (id) => {
        this.gridFrames.revoke(id);
      },
      syncFormats: () => this.syncFormats(),
      prunePreviews: () => {
        this.previews.prune();
      },
    });
  }

  /** Opens the preview of a widget from a clone of its project (#693). */
  preview(
    place: PreviewPlace,
    mode: PreviewMode,
    theme: WidgetTheme,
    ownHosts: readonly string[],
  ): Promise<WidgetPreview> {
    return this.previews.open(place, mode, theme, ownHosts);
  }

  /** Approves "My data" for the preview of a clone. The installed widget gets nothing from it. */
  approvePreview(
    place: PreviewPlace,
    digest: string,
    values: Readonly<Record<string, WidgetInputValue>>,
    theme: WidgetTheme,
    ownHosts: readonly string[],
  ): Promise<WidgetPreview> {
    return this.previews.approve(place, digest, values, theme, ownHosts);
  }

  /** The list of the settings: the vault entries, then each widget project, then each base widget. */
  list(): WidgetItem[] {
    const entries = readWidgetList(this.options.vaultPath);
    const listed = new Set(entries.map((entry) => entry.id));
    const projects = new Set(this.catalog.projectAddresses().map((address) => address.id));
    return this.catalog.allAddresses(entries).map(({ address, entry }) => {
      const record = this.options.approvals.get(address.id);
      const reviewed = this.reviews.get(address.id);
      const sources: WidgetSource[] = [
        ...(listed.has(address.id) ? ["list" as const] : []),
        ...(projects.has(address.id) ? ["project" as const] : []),
        ...(this.catalog.isBase(address.id) ? ["base" as const] : []),
      ];
      return {
        id: address.id,
        repository: address.url,
        owner: address.owner,
        name: this.options.redact(record?.name ?? reviewed?.manifest?.name ?? this.catalog.fallbackName(address)),
        sources,
        state: entry?.enabled !== true ? "off" : matches(record, entry) ? "on" : "approve",
        size: record?.size ?? reviewed?.manifest?.size ?? null,
        layout: entry?.layout ?? {},
        problems: reviewed === undefined ? null : reviewed.problems.map((problem) => this.options.redact(problem)),
        update: this.updateChecks.waitingOf(address.id),
        checkProblem: this.updateChecks.failureOf(address.id),
      };
    });
  }

  /** Adds a widget by its address, off. */
  add(text: string): WidgetItem[] {
    const address = widgetAddress(text);
    if (address === null)
      throw new EvaError(
        "widget_invalid",
        "This is not the address of a GitHub repository, such as https://github.com/owner/name.",
      );
    const entries = readWidgetList(this.options.vaultPath);
    if (entries.some((entry) => entry.id === address.id))
      throw new EvaError("widget_invalid", "This widget is in the list already.");
    writeWidgetList(this.options.vaultPath, [
      ...entries,
      { id: address.id, repository: address.url, enabled: false, inputs: {} },
    ]);
    return this.list();
  }

  /** Reads the manifest at the newest commit, and checks it, its schemas and its hosts. */
  review(id: string, ownHosts: readonly string[]): Promise<WidgetReview> {
    return this.reviews.review(id, ownHosts);
  }

  /** Reviews each widget whose last review is old, so the list shows each manifest problem. */
  async reviewAll(ownHosts: readonly string[]): Promise<WidgetItem[]> {
    await this.reviews.reviewAll(() => this.list(), ownHosts);
    return this.list();
  }

  /**
   * Approves the widget at the reviewed commit with these input values, installs that commit and
   * turns the widget on. Eva checks the manifest again at that commit: the page's copy grants nothing.
   * A written format that conflicts with the folder's fails, unless `readOnly`: each input with a
   * conflict then gets read access only (#692).
   */
  async approve(
    id: string,
    commit: string,
    values: Readonly<Record<string, WidgetInputValue>>,
    ownHosts: readonly string[],
    readOnly = false,
  ): Promise<WidgetItem[]> {
    const address = this.catalog.known(id);
    const reviewed = this.reviews.get(id);
    if (reviewed?.commit !== commit) throw new EvaError("widget_invalid", "The widget changed. Open it again.");
    const manifest = reviewed.manifest;
    if (manifest === null) throw new EvaError("widget_invalid", reviewed.problems.join(" "));
    const kept = checkValues(this.options.vaultPath, manifest.inputs, values);
    for (const host of manifest.hosts) {
      const hostCheck = checkHost(host.url, ownHosts);
      if (!hostCheck.ok) throw new EvaError("widget_invalid", hostCheck.reason);
    }
    // The same rule turns a manifest into a grant for an approval, an update and a preview.
    const { grant } = grantChange(null, manifest, kept, new Set(), new Set());
    const paths = grant.paths;
    // Before the install: the copy must keep the approved commit while the approval can still fail.
    const conflicts = this.formats.conflictsOf(
      id,
      manifest.name,
      paths,
      await schemasAt(this.options.copies, address, commit, paths),
    );
    // Reading is always allowed. Only a write that conflicts needs the person's choice.
    const written = new Map(
      [...conflicts].filter(([input]) => paths.some((each) => each.input === input && each.access === "write")),
    );
    if (written.size > 0 && !readOnly) throw new EvaError("widget_format_conflict", conflictText(manifest, written));
    // Read access only: the widget then sets no format, so the folder keeps the other widgets' fields.
    const approvedPaths = paths.map((approved): ApprovedPath =>
      conflicts.has(approved.input) ? { ...approved, access: "read", schema: null } : approved,
    );
    await this.installs.installCopy(address, commit);
    this.options.approvals.save(id, {
      repository: address.url,
      commit,
      name: manifest.name,
      size: manifest.size,
      entry: manifest.entry,
      ...grant,
      paths: approvedPaths,
      approvedAt: this.options.now().toISOString(),
    });
    this.gridFrames.revoke(id);
    // An approved update ends its wait; a newer commit than the approved one asks again.
    this.updateChecks.clearWaiting(id, false);
    this.catalog.saveEntry(address, { enabled: true, inputs: kept });
    // In the background: a vault sync step can hold the vault for a while, and the approval is done.
    void this.syncFormats();
    return this.list();
  }

  /**
   * Writes the data formats again. It waits for no running Assistant turn: a write then would land
   * in the turn's snapshots. The next sync step tries again, as it does after a failure.
   */
  async syncFormats(): Promise<void> {
    if (this.options.formats?.vaultBusy() === true) return;
    try {
      await this.formats.sync();
    } catch (error) {
      this.options.formats?.log(error instanceof Error ? error.message : String(error));
    }
  }

  /** What each default place of a form is on the disk (#984), by its path: the form offers only a place that fits. */
  defaultPlaces(paths: readonly string[]): Record<string, DefaultPlace> {
    return Object.fromEntries(paths.map((path) => [path, defaultPlace(this.options.vaultPath, path)]));
  }

  /** Creates a default folder of a form after the person's tap (#984), between two sync steps. */
  async createFolder(path: string): Promise<void> {
    await this.options.exclusive(() => createDefaultFolder(this.options.vaultPath, path));
  }

  /** Checks each approved widget for a new commit (#693). `force` checks every widget now, also one that is not due. */
  checkUpdates(force = false, ownHosts?: readonly string[]): Promise<void> {
    return this.updateChecks.checkUpdates(force, ownHosts);
  }

  /** Keeps the installed version, and asks again only for a newer commit than the waiting one. */
  refuseUpdate(id: string): WidgetItem[] {
    this.updateChecks.refuseUpdate(id);
    return this.list();
  }

  /** Turns a widget off, or on again with its approval. With no matching approval, the page must review it. */
  setEnabled(id: string, enabled: boolean): WidgetItem[] {
    const address = this.catalog.known(id);
    this.gridFrames.revoke(id);
    const entry = readWidgetList(this.options.vaultPath).find((candidate) => candidate.id === id);
    if (enabled && (entry === undefined || !matches(this.options.approvals.get(id), entry)))
      throw new EvaError("widget_needs_approval", "Approve this widget on this computer first.");
    this.catalog.saveEntry(address, { enabled, inputs: entry?.inputs ?? {} });
    return this.list();
  }

  /** Removes the approval, the copy and the vault entry. The person's data stays. */
  remove(id: string): WidgetItem[] {
    const address = this.catalog.known(id);
    this.gridFrames.revoke(id);
    this.reviews.forget(id);
    this.updateChecks.clearWaiting(id, true);
    this.updateChecks.checkFailed(id, null);
    this.options.updates?.state.remove(id);
    this.options.approvals.remove(id);
    this.options.copies.remove(address);
    const entries = readWidgetList(this.options.vaultPath);
    writeWidgetList(
      this.options.vaultPath,
      entries.filter((entry) => entry.id !== id),
    );
    // The state is the widget's own: it goes with the widget. Turn off keeps it.
    removeWidgetState(this.options.vaultPath, id);
    // In the background: the list answers at once, and the formats lose the widget's fields.
    void this.syncFormats();
    return this.list();
  }

  /**
   * Saves the layout of the home grid in one write, so the editor makes one vault commit. A form
   * with slots gives each named widget its new slot; a widget that is off keeps its own. A null form
   * clears that form for every widget, so its default comes back. An unknown id changes nothing.
   * `header` names the widget of the header slot beside the greeting (#1007), or none; null clears
   * the choice of every widget, so the default comes back.
   */
  saveLayout(change: LayoutChange): WidgetItem[] {
    const entries = readWidgetList(this.options.vaultPath);
    const layouts = new Map<string, WidgetLayout>();
    for (const entry of entries) {
      let layout: { -readonly [key in keyof WidgetLayout]?: WidgetLayout[key] } = { ...entry.layout };
      let changed = false;
      for (const form of layoutForms) {
        const slots = change[form];
        if (slots === undefined) continue;
        const slot = slots?.[entry.id];
        if (slots === null) {
          const { [form]: _cleared, ...rest } = layout;
          layout = rest;
          changed = true;
        } else if (slot !== undefined) {
          layout = { ...layout, [form]: slot };
          changed = true;
        }
      }
      if (change.header !== undefined) {
        const { header: _old, ...rest } = layout;
        const header = this.headerChoice(entry.id, change.header);
        layout = header === undefined ? rest : { ...rest, header };
        changed = true;
      }
      // An entry that does not change keeps its raw key as it is, with any key of a later Eva.
      if (changed) layouts.set(entry.id, layout);
    }
    writeWidgetList(this.options.vaultPath, entries, layouts);
    return this.list();
  }

  /**
   * The saved choice of the header slot for one widget: true for the widget in the slot. A widget
   * of the size `header` elsewhere saves false, or the default would put it back. Any other widget saves nothing.
   */
  private headerChoice(id: string, header: { readonly id: string | null } | null): boolean | undefined {
    if (header === null) return undefined;
    if (header.id === id) return true;
    return this.options.approvals.get(id)?.size === "header" ? false : undefined;
  }

  /**
   * The cards of the grid, in the list order, each with a token. A token in `keep` that still
   * works for its widget stays, so a reconnect does not reload a widget.
   */
  frames(theme: WidgetTheme, keep: readonly string[]): WidgetFrame[] {
    return this.gridFrames.frames(theme, keep);
  }

  /** Ends the tokens of a page that closes. */
  release(tokens: readonly string[]): void {
    this.gridFrames.release(tokens);
    this.previews.release(tokens);
  }

  /** True while the token works: its widget is on, approved and unchanged, or its preview is open. */
  isLive(token: string): boolean {
    if (this.previews.has(token)) return this.previews.isLive(token);
    return this.gridFrames.liveSession(token) !== null;
  }

  /** The approved hosts of a token, for the policy of its answers. */
  hostsOf(token: string): readonly string[] {
    if (this.previews.has(token)) return this.previews.hostsOf(token);
    return this.gridFrames.hostsOf(token);
  }

  /**
   * Answers one request of a widget, or null for a token that does not work. `path` is the
   * decoded part after the token. A contract path never falls through to the copy's mock files.
   */
  async serve(
    token: string,
    path: string,
    method: string,
    body: Uint8Array | null,
    query: URLSearchParams = new URLSearchParams(),
  ): Promise<WidgetAnswer | null> {
    if (this.previews.has(token)) return this.previews.serve(token, path, method, body, query);
    const live = this.gridFrames.liveSession(token);
    if (live === null) return null;
    return answerWidgetRequest(
      live,
      { path, method, body, query },
      {
        ...this.options,
        wrote: (written) => this.formats.wrote(written),
        isInstalling: (installed) => this.installs.isInstalling(installed),
      },
    );
  }
}
