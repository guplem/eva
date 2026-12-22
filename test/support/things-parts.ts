/** The parts of the Things service of the person, over a small vault, for the tests of one part. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SessionWriter } from "../../src/core/things/session-writer.ts";
import { ThingPaths } from "../../src/core/things/thing-paths.ts";
import type { ThingsOwner } from "../../src/core/things/thing-scan.ts";
import { ThingWriter } from "../../src/core/things/thing-writer.ts";
import { ThingsReader } from "../../src/core/things/things-state.ts";

export interface ThingsParts {
  readonly vaultPath: string;
  readonly owner: ThingsOwner;
  readonly reader: ThingsReader;
  readonly paths: ThingPaths;
  readonly sessions: SessionWriter;
  readonly writer: ThingWriter;
  /** What the parts told: "session", or the path of a changed Thing. */
  readonly told: string[];
  put(path: string, text: string): void;
  text(path: string): string;
  dispose(): void;
}

export function thingsParts(now: Date = new Date("2026-12-20T09:00:00Z")): ThingsParts {
  const vaultPath = mkdtempSync(join(tmpdir(), "eva-things-parts-"));
  const owner = "person";
  const told: string[] = [];
  let ids = 0;
  const reader = new ThingsReader({
    vaultPath,
    owner,
    clock: { now: () => now },
    timeZone: () => "Europe/Madrid",
    caseFolders: () => ["Life/Cases"],
  });
  const paths = new ThingPaths({ vaultPath, owner });
  const sessions = new SessionWriter({ vaultPath, reader, onSessionChange: () => told.push("session") });
  const writer = new ThingWriter({
    vaultPath,
    reader,
    paths,
    sessions,
    newId: () => `id-${String(++ids)}`,
    onChange: ({ path }) => told.push(path),
  });
  return {
    vaultPath,
    owner,
    reader,
    paths,
    sessions,
    writer,
    told,
    put: (path, text) => {
      mkdirSync(dirname(join(vaultPath, path)), { recursive: true });
      writeFileSync(join(vaultPath, path), text);
    },
    text: (path) => readFileSync(join(vaultPath, path), "utf-8"),
    dispose: () => {
      rmSync(vaultPath, { recursive: true, force: true });
    },
  };
}
