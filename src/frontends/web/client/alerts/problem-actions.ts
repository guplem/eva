/** The button that fixes each open problem, picked from the problem's key, never from its text. */
import type { EngineName } from "../../../../shared/engine-port.ts";
import type { CalendarAnswer, VaultSyncState } from "../api/api.ts";
import { evaWorkAddressOf } from "../app/navigation.ts";
import { settingsHome, type SettingsRoute } from "../settings/settings-routes.ts";

/** The key of the question about a deleted calendar event, before the Thing's id (#1414). */
export const thingCalendarPrefix = "thing_calendar:";

/** The key of a failed run of Eva's work, before the Thing's id (#1417). */
const evaWorkPrefix = "eva_work:";

/** The page of the Thing of Eva's work that a problem names. */
export function evaWorkAddressOfProblem(key: string): string {
  return evaWorkAddressOf(key.startsWith(evaWorkPrefix) ? key.slice(evaWorkPrefix.length) : null);
}

export type ProblemAction =
  | "pick_version"
  | "open_eva_work"
  | "open_settings"
  | "choose_template_version"
  | "review_widget_update"
  | "create_vault_places"
  | "choose_location"
  | "restore_event"
  | "complete_thing"
  | "clear_times";

export const problemActionLabels: Readonly<Record<ProblemAction, string>> = {
  pick_version: "Pick a version",
  open_eva_work: "Open Eva's work",
  open_settings: "Open Settings",
  choose_template_version: "Choose a version",
  review_widget_update: "Review the update",
  create_vault_places: "Create them",
  choose_location: "Choose another location",
  restore_event: "Create it again",
  complete_thing: "Complete the Thing",
  clear_times: "Clear its start and finish",
};

/** The answer that each button of the question about a deleted calendar event sends (#1438). */
export const calendarAnswerOf: Readonly<Partial<Record<ProblemAction, CalendarAnswer>>> = {
  restore_event: "restore",
  complete_thing: "complete",
  clear_times: "clear",
};

/** A saved login can still have expired, so an engine's card must not say that the login works. */
export function engineLoginExpired(problems: readonly { readonly key: string }[], engine: EngineName): boolean {
  return problems.some((problem) => problem.key === `engine_login:${engine}`);
}

/** A relayed problem belongs to another machine: its own page fixes it. */
export function isOtherMachineProblem(key: string): boolean {
  return key.startsWith("machine:");
}

/** Null: no button can fix it from here. Settings also holds the conflict list. */
export function problemAction(key: string, syncStatus: VaultSyncState["status"]): ProblemAction | null {
  if (key.startsWith(evaWorkPrefix)) return "open_eva_work";
  if (isOtherMachineProblem(key)) return null;
  // Only a step outside Eva closes it, such as an install on Linux. Its help link says which (#825).
  // A Windows Search that hangs needs a restart of the computer (#942).
  if (key === "shell_wall" || key === "bwrap_profile_left" || key === "windows_search") return null;
  // Only a new key or password in the file helps, and no page of Eva changes it (#1110).
  if (key.startsWith("vault_plain_history:")) return null;
  if (key === "vault_sync" && syncStatus === "conflict") return "pick_version";
  if (key === "template_alignment") return "choose_template_version";
  // One tap fixes the vault from the phone (#1183). The second button offers another location.
  if (key === "vault_places") return "create_vault_places";
  if (key.startsWith("widget_update:")) return "review_widget_update";
  // The question about a calendar event that someone deleted has three answers (#1438).
  if (key.startsWith(thingCalendarPrefix)) return "restore_event";
  return "open_settings";
}

/**
 * The other ways to fix a problem, next to its main button. The question about a deleted calendar event has its
 * other two answers here (#1438). Missing vault places can also move: their card holds a field for another location
 * of each Life place and the About me note.
 */
export function moreProblemActions(key: string): readonly ProblemAction[] {
  if (key.startsWith(thingCalendarPrefix)) return ["complete_thing", "clear_times"];
  return key === "vault_places" ? ["choose_location"] : [];
}

/** The card that fixes each problem, by its key: the card that the problem's message names (#799). */
const problemCards: Readonly<Record<string, SettingsRoute>> = {
  vault_sync: { section: "vault", item: "vault-sync" },
  vault_password: { section: "vault", item: "encrypted-files" },
  vault_key_changed: { section: "vault", item: "encrypted-files" },
  vault_secret_files: { section: "vault", item: "encrypted-files" },
  template_alignment: { section: "vault", item: "template-alignment" },
  // The person updates the vault from its card (#801).
  vault_structure: { section: "vault", item: "vault-structure" },
  // The card lists the missing places, with Create them and a field for another location (#1183).
  vault_places: { section: "vault", item: "life-places" },
  default_engine: { section: "updates", item: "versions" },
  engine_update: { section: "updates", item: "versions" },
  default_engine_restart: { section: "updates", item: "restart" },
  update: { section: "updates", item: "eva-updates" },
  vault_ahead: { section: "updates", item: "eva-updates" },
  last_location: { section: "personalize", item: "location" },
  telegram_poll: { section: "connections", item: "telegram" },
  telegram_start: { section: "connections", item: "telegram" },
};

/** The part of Settings that fixes a problem, as a search result opens it. An unknown key opens the home page. */
export function problemSettingsRoute(key: string): SettingsRoute {
  const card = problemCards[key];
  if (card !== undefined) return card;
  // The engine name is also the id of its card.
  if (key.startsWith("engine_login:")) return { section: "engines", item: key.slice("engine_login:".length) };
  if (key.startsWith("widget_check:") || key.startsWith("widget_update:"))
    return { section: "personalize", item: "widgets" };
  return settingsHome;
}

/**
 * The button of an entry whose problem is not open: a vault structure entry, news of #773 or a
 * warning of #801, opens its Settings card while the upgrade is open to this computer. The card is
 * the one way in.
 */
export function closedEntryAction(key: string, canUpgradeVault: boolean): ProblemAction | null {
  return key === "vault_structure" && canUpgradeVault ? "open_settings" : null;
}

/** The problems that need the person: not snoozed, not dismissed. An older Eva sends no mark. */
export function shownProblems<Problem extends { readonly hidden?: boolean }>(problems: readonly Problem[]): Problem[] {
  return problems.filter((problem) => problem.hidden !== true);
}

/** A dismiss, a snooze or a bring back that the page sent, before Eva answers (#1315). */
export interface PendingMark {
  readonly hidden: boolean;
  readonly snoozedUntil?: string;
}

/** Shows each mark that the page sent and Eva has not answered yet, so a poll does not undo the tap. */
export function withPendingMarks<Problem extends { readonly key: string; readonly hidden?: boolean }>(
  problems: readonly Problem[],
  pending: ReadonlyMap<string, PendingMark>,
): Problem[] {
  return problems.map((problem) => {
    const mark = pending.get(problem.key);
    if (mark === undefined) return problem;
    const { snoozedUntil: _old, ...rest } = problem as Problem & { readonly snoozedUntil?: string };
    return { ...rest, ...mark } as Problem;
  });
}
