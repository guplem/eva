import { describe, expect, test } from "bun:test";
import type { HistoryEntry } from "../../../../../../src/core/alerts/notification-history.ts";
import {
  entryState,
  notificationTopic,
  sameProblemEntries,
} from "../../../../../../src/frontends/web/client/alerts/notification-details.ts";

function entry(seq: number, key: string, level: HistoryEntry["level"]): HistoryEntry {
  return { seq, key, level, message: `m${String(seq)}`, at: new Date(2026, 9, 25, 9, seq).toISOString(), read: false };
}

describe("notificationTopic", () => {
  test("explains why Eva cannot save the location (#689)", () => {
    expect(notificationTopic("last_location").title).toBe("Your location");
    expect(notificationTopic("last_location").meaning).toContain("Life/About me.md");
  });

  test("picks the topic by the key's kind, never by the id after it", () => {
    expect(notificationTopic("engine_login:pi").title).toBe(notificationTopic("engine_login:claude-code").title);
    expect(notificationTopic("eva_work:a").title).toBe("Eva's work");
    expect(notificationTopic("migration_failed:vault").title).toBe("File upgrade failed");
  });

  test("names the other computer of a relayed problem, with the topic of its own key", () => {
    const topic = notificationTopic("machine:laptop:vault_sync");
    expect(topic.title).toBe("On laptop: Vault sync");
    expect(topic.meaning).toStartWith("Another computer, laptop, reports this.");
    expect(topic.meaning).toContain(notificationTopic("vault_sync").meaning);
  });

  test("explains every key that Eva writes in the history", () => {
    const keys = [
      "vault_sync",
      "update",
      "update_held_back",
      "engine_update",
      "engine_login:claude-code",
      "default_engine",
      "default_engine_restart",
      "eva_work:lunch",
      "template_alignment",
      "vault_ahead",
      "vault_places",
      "machine_ahead",
      "migration_failed:vault",
      "unclean_exit",
      "telegram_poll",
    ];
    for (const key of keys) expect(notificationTopic(key).title).not.toBe("Notification");
  });

  test("gives a plain topic to a key it does not know", () => {
    expect(notificationTopic("something_new").title).toBe("Notification");
    expect(notificationTopic("machine:laptop").title).toBe("Notification");
  });
});

describe("sameProblemEntries", () => {
  test("lists every entry of the same key, newest first by seq", () => {
    const entries = [entry(1, "a", "warn"), entry(2, "b", "news"), entry(3, "a", "resolved"), entry(4, "a", "warn")];
    expect(sameProblemEntries(entries, "a").map((kept) => kept.seq)).toEqual([4, 3, 1]);
  });
});

describe("entryState", () => {
  test("says whether the problem of an entry is still open or solved", () => {
    expect(entryState(entry(1, "a", "warn"), new Set(["a"]))).toBe("open");
    expect(entryState(entry(1, "a", "resolved"), new Set(["a"]))).toBe("open");
    expect(entryState(entry(1, "a", "error"), new Set())).toBe("solved");
    expect(entryState(entry(1, "a", "resolved"), new Set())).toBe("solved");
  });

  test("gives news no state: it is no problem", () => {
    expect(entryState(entry(1, "a", "news"), new Set(["a"]))).toBeNull();
  });

  test("gives the vault structure warning no state: a read warning is not solved (#801)", () => {
    expect(entryState(entry(1, "vault_structure", "warn"), new Set())).toBeNull();
    expect(entryState(entry(1, "vault_structure", "warn"), new Set(["vault_structure"]))).toBeNull();
  });

  test("gives a shell sandbox gap that is not open no state: on Windows it became news, not solved (#825)", () => {
    expect(entryState(entry(1, "shell_wall", "warn"), new Set())).toBeNull();
    expect(entryState(entry(1, "machine:laptop:shell_wall", "warn"), new Set())).toBeNull();
    expect(entryState(entry(1, "shell_wall", "warn"), new Set(["shell_wall"]))).toBe("open");
  });

  test("gives a one-off problem no state: it is never open, but not solved either", () => {
    expect(entryState(entry(1, "migration_failed:vault", "error"), new Set())).toBeNull();
    expect(entryState(entry(1, "unclean_exit", "warn"), new Set())).toBeNull();
  });
});

describe("the notice about plain versions on the vault remote (#1110)", () => {
  test("has its own topic, and a read notice never shows as solved, here or relayed from another computer", () => {
    expect(notificationTopic("vault_plain_history:deploy/id.key").title).toBe("Plain versions on the vault remote");
    expect(entryState(entry(1, "vault_plain_history:deploy/id.key", "warn"), new Set())).toBeNull();
    expect(entryState(entry(1, "machine:laptop:vault_plain_history:deploy/id.key", "warn"), new Set())).toBeNull();
  });
});
