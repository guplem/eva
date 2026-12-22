import { randomBytes } from "node:crypto";
import { widgetAddress, type WidgetAddress } from "./widget-address.ts";
import { matches, type WidgetApproval, type WidgetApprovals } from "./widget-approvals.ts";
import type { WidgetCatalog } from "./widget-catalog.ts";
import type { WidgetManifest } from "./widget-contract.ts";
import type { WidgetAskType } from "./widget-kinds.ts";
import type { WidgetLayout } from "./widget-layout.ts";
import { readWidgetList, type WidgetEntry } from "./widget-list.ts";
import type { WidgetTheme } from "./widget-policy.ts";

/** One card of the grid. */
export interface WidgetFrame {
  readonly id: string;
  readonly name: string;
  readonly size: WidgetManifest["size"];
  /** The saved place and size, for each form. The page places the card with `placeWidgets`. */
  readonly layout: WidgetLayout;
  /** The token path of the entry page, or null for a widget to approve on this computer. */
  readonly src: string | null;
  readonly token: string | null;
  /** The approved asks of contract 3, which the page answers for this widget. Empty for a widget to approve. */
  readonly asks: readonly WidgetAskType[];
}

export interface FrameSession {
  readonly id: string;
  readonly commit: string;
  theme: WidgetTheme;
  readonly expiresAt: number;
}

/** A token ends after this time. The page asks again before, so a phone that stays open keeps working. */
const tokenLifeMs = 6 * 60 * 60_000;

/** A token with less life left is replaced at the next ask. The page asks each minute while it is in view. */
const tokenRenewMs = 60 * 60_000;

/** What a token that works stands for: the approved widget and its vault entry. */
export interface LiveWidget {
  readonly session: FrameSession;
  readonly record: WidgetApproval;
  readonly entry: WidgetEntry;
  readonly address: WidgetAddress;
}

export interface WidgetFramesOptions {
  readonly vaultPath: string;
  readonly approvals: WidgetApprovals;
  readonly catalog: WidgetCatalog;
  readonly redact: (text: string) => string;
  readonly now: () => Date;
}

/** The cards of the home grid and their tokens. A token stands for one widget at one approved commit. */
export class WidgetFrames {
  private readonly options: WidgetFramesOptions;
  private readonly catalog: WidgetCatalog;
  private readonly sessions: Map<string, FrameSession>;

  constructor(options: WidgetFramesOptions) {
    this.options = options;
    this.catalog = options.catalog;
    this.sessions = new Map();
  }

  /**
   * The cards of the grid, in the list order, each with a token. A token in `keep` that still
   * works for its widget stays, so a reconnect does not reload a widget.
   */
  frames(theme: WidgetTheme, keep: readonly string[]): WidgetFrame[] {
    const now = this.options.now().getTime();
    for (const [token, session] of this.sessions) if (session.expiresAt <= now) this.sessions.delete(token);
    const kept = new Map<string, string>();
    for (const token of keep) {
      const session = this.sessions.get(token);
      if (session !== undefined && session.expiresAt - now > tokenRenewMs) kept.set(session.id, token);
    }
    return readWidgetList(this.options.vaultPath)
      .filter((entry) => entry.enabled)
      .map((entry) => {
        const record = this.options.approvals.get(entry.id);
        const address = widgetAddress(entry.repository);
        const name = address === null ? entry.id : this.catalog.fallbackName(address);
        if (record === null || !matches(record, entry))
          return {
            id: entry.id,
            name: this.options.redact(name),
            size: record?.size ?? "small",
            layout: entry.layout ?? {},
            src: null,
            token: null,
            asks: [],
          };
        let token = kept.get(entry.id);
        const session = token === undefined ? undefined : this.sessions.get(token);
        if (token === undefined || session?.commit !== record.commit) {
          token = randomBytes(32).toString("base64url");
          this.sessions.set(token, { id: entry.id, commit: record.commit, theme, expiresAt: now + tokenLifeMs });
        } else {
          session.theme = theme;
        }
        return {
          id: entry.id,
          name: this.options.redact(record.name),
          size: record.size,
          layout: entry.layout ?? {},
          src: `/widgets/${token}/${record.entry}`,
          token,
          asks: record.asks,
        };
      });
  }

  /** Ends the tokens of a page that closes. */
  release(tokens: readonly string[]): void {
    for (const token of tokens) this.sessions.delete(token);
  }

  /** The approved hosts of a token, for the policy of its answers. It reads no vault file: each answer needs it. */
  hostsOf(token: string): readonly string[] {
    const session = this.sessions.get(token);
    return session === undefined ? [] : (this.options.approvals.get(session.id)?.hosts ?? []);
  }

  liveSession(token: string): LiveWidget | null {
    const session = this.sessions.get(token);
    if (session === undefined) return null;
    const record = this.options.approvals.get(session.id);
    if (session.expiresAt <= this.options.now().getTime() || record?.commit !== session.commit) {
      this.sessions.delete(token);
      return null;
    }
    // A failed read of the vault list, such as during a sync, refuses this request only: the
    // token stays, so the widget works again at its next request. Off and remove end it in `revoke`.
    const entry = readWidgetList(this.options.vaultPath).find((candidate) => candidate.id === session.id);
    const address = widgetAddress(record.repository);
    if (entry?.enabled !== true || !matches(record, entry) || address === null) return null;
    return { session, record, entry, address };
  }

  /** Ends the tokens of a widget. */
  revoke(id: string): void {
    for (const [token, session] of this.sessions) if (session.id === id) this.sessions.delete(token);
  }
}
