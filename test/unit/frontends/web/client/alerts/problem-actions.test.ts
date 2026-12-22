import { describe, expect, test } from "bun:test";
import {
  engineLoginExpired,
  closedEntryAction,
  evaWorkAddressOfProblem,
  isOtherMachineProblem,
  problemAction,
  problemSettingsRoute,
  moreProblemActions,
  shownProblems,
  withPendingMarks,
} from "../../../../../../src/frontends/web/client/alerts/problem-actions.ts";
import {
  searchEntries,
  settingsHome,
  type SettingsRoute,
} from "../../../../../../src/frontends/web/client/settings/settings-routes.ts";

describe("closedEntryAction", () => {
  test("a vault structure entry of any level opens its Settings card, and other entries have no button (#801)", () => {
    expect(closedEntryAction("vault_structure", true)).toBe("open_settings");
    // After the upgrade, or on a satellite, the entry has no button.
    expect(closedEntryAction("vault_structure", false)).toBeNull();
    expect(closedEntryAction("update_held_back", true)).toBeNull();
  });
});

describe("problemAction", () => {
  test("a vault conflict opens the note picker", () => {
    expect(problemAction("vault_sync", "conflict")).toBe("pick_version");
  });

  test("another sync problem opens Settings, where Sync now is", () => {
    expect(problemAction("vault_sync", "offline")).toBe("open_settings");
  });

  test("missing vault places get Create them (#1183)", () => {
    expect(problemAction("vault_places", "ok")).toBe("create_vault_places");
  });

  test("missing vault places also open their card, to choose another location (#1183)", () => {
    expect(moreProblemActions("vault_places")).toEqual(["choose_location"]);
    expect(problemSettingsRoute("vault_places")).toEqual({ section: "vault", item: "life-places" });
    expect(moreProblemActions("vault_sync")).toEqual([]);
  });

  test("the question about a deleted calendar event has its three answers (#1438)", () => {
    expect(problemAction("thing_calendar:dentist", "ok")).toBe("restore_event");
    expect(moreProblemActions("thing_calendar:dentist")).toEqual(["complete_thing", "clear_times"]);
  });

  test("a template part that differs opens its card", () => {
    expect(problemAction("template_alignment", "ok")).toBe("choose_template_version");
  });

  test("a failed run of Eva's work opens its Thing (#1417)", () => {
    expect(problemAction("eva_work:lunch", "ok")).toBe("open_eva_work");
    expect(evaWorkAddressOfProblem("eva_work:lunch walk")).toBe("#/eva-work/lunch%20walk");
  });

  test("a problem of another machine has no button here: that machine fixes it", () => {
    expect(problemAction("machine:example-pc:update", "ok")).toBeNull();
    expect(isOtherMachineProblem("machine:example-pc:update")).toBe(true);
    expect(isOtherMachineProblem("update")).toBe(false);
  });

  test("the shell sandbox gap has no button: no part of Settings fixes it (#825)", () => {
    expect(problemAction("shell_wall", "ok")).toBeNull();
    expect(problemAction("windows_search", "ok")).toBeNull();
    // The install command removes a leftover AppArmor profile, not Settings (#903).
    expect(problemAction("bwrap_profile_left", "ok")).toBeNull();
  });

  test("a widget update that waits opens the widget list, where the person answers it", () => {
    expect(problemAction("widget_update:example-owner/habits:0123456789ab", "ok")).toBe("review_widget_update");
  });

  test("an expired engine login opens Settings, on the card of that engine", () => {
    expect(problemAction("engine_login:claude-code", "ok")).toBe("open_settings");
    expect(problemAction("engine_login:pi", "ok")).toBe("open_settings");
  });

  test("every other problem opens Settings", () => {
    expect(problemAction("update", "ok")).toBe("open_settings");
    expect(problemAction("vault_structure", "ok")).toBe("open_settings");
    expect(problemAction("telegram_poll", "ok")).toBe("open_settings");
  });
});

describe("problemSettingsRoute", () => {
  test("each problem opens the card that fixes it, as a search result does (#799)", () => {
    const cases: [string, SettingsRoute][] = [
      ["vault_sync", { section: "vault", item: "vault-sync" }],
      ["vault_password", { section: "vault", item: "encrypted-files" }],
      ["vault_key_changed", { section: "vault", item: "encrypted-files" }],
      ["vault_secret_files", { section: "vault", item: "encrypted-files" }],
      ["template_alignment", { section: "vault", item: "template-alignment" }],
      ["vault_structure", { section: "vault", item: "vault-structure" }],
      ["vault_places", { section: "vault", item: "life-places" }],
      ["engine_login:claude-code", { section: "engines", item: "claude-code" }],
      ["engine_login:pi", { section: "engines", item: "pi" }],
      ["default_engine", { section: "updates", item: "versions" }],
      ["engine_update", { section: "updates", item: "versions" }],
      ["default_engine_restart", { section: "updates", item: "restart" }],
      ["update", { section: "updates", item: "eva-updates" }],
      ["vault_ahead", { section: "updates", item: "eva-updates" }],
      ["last_location", { section: "personalize", item: "location" }],
      ["telegram_poll", { section: "connections", item: "telegram" }],
      ["telegram_start", { section: "connections", item: "telegram" }],
      ["widget_check:example-owner/habits", { section: "personalize", item: "widgets" }],
      ["widget_update:example-owner/habits:0123456789ab", { section: "personalize", item: "widgets" }],
    ];
    for (const [key, route] of cases) {
      expect([key, problemSettingsRoute(key)]).toEqual([key, route]);
      // The card exists, so the search finds it too.
      expect(searchEntries.some((entry) => entry.section === route.section && entry.item === route.item)).toBe(true);
    }
  });

  test("an unknown problem opens the Settings home page", () => {
    expect(problemSettingsRoute("something_new")).toEqual(settingsHome);
  });
});

describe("engineLoginExpired", () => {
  test("is true only while the login problem of that engine is open", () => {
    expect(engineLoginExpired([{ key: "update" }, { key: "engine_login:claude-code" }], "claude-code")).toBe(true);
    expect(
      engineLoginExpired(
        [{ key: "engine_login:pi" }, { key: "machine:example-pc:engine_login:claude-code" }],
        "claude-code",
      ),
    ).toBe(false);
    expect(engineLoginExpired([{ key: "engine_login:pi" }], "pi")).toBe(true);
  });
});

describe("shownProblems", () => {
  test("leaves out a problem that the person hid, and keeps one from an older Eva with no mark (#541)", () => {
    const problems: { key: string; level: string; message: string; hidden?: boolean }[] = [
      { key: "update", level: "warn", message: "Hidden.", hidden: true },
      { key: "vault_sync", level: "error", message: "Shown.", hidden: false },
      { key: "telegram_poll", level: "warn", message: "Older Eva." },
    ];
    expect(shownProblems(problems).map((problem) => problem.key)).toEqual(["vault_sync", "telegram_poll"]);
  });
});

describe("withPendingMarks", () => {
  test("shows each dismiss, snooze and bring back that Eva has not answered yet, and leaves the others", () => {
    const until = "2026-10-26T09:00:00.000Z";
    const problems = [
      { key: "update", hidden: false },
      { key: "vault_sync", hidden: false },
      { key: "telegram_poll", hidden: true, snoozedUntil: until },
      { key: "eva_work:a", hidden: false },
    ];
    const pending = new Map([
      ["update", { hidden: true }],
      ["vault_sync", { hidden: true, snoozedUntil: until }],
      ["telegram_poll", { hidden: false }],
    ]);
    expect(withPendingMarks(problems, pending)).toEqual([
      { key: "update", hidden: true },
      { key: "vault_sync", hidden: true, snoozedUntil: until },
      { key: "telegram_poll", hidden: false },
      { key: "eva_work:a", hidden: false },
    ]);
  });
});

describe("the notice about plain versions on the vault remote (#1110)", () => {
  test("has no button: only a new key or password in the file helps", () => {
    expect(problemAction("vault_plain_history:deploy/id.key", "ok")).toBeNull();
  });
});
