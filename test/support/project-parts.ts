/** A software project with one local repository, its clone parts and a session manager, for the unit tests of the parts. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClonePool } from "../../src/core/projects/clone-pool.ts";
import { CloneUse } from "../../src/core/projects/clone-use.ts";
import { CloneOriginStore } from "../../src/core/projects/clones.ts";
import { discoverProjects, type Project } from "../../src/core/projects/project-catalog.ts";
import { findProject } from "../../src/core/projects/project-lookup.ts";
import type { ProjectWorkOptions } from "../../src/core/projects/project-work.ts";
import { SessionManager, type SessionManagerOptions } from "../../src/core/sessions/session-manager.ts";
import { systemProcessRunner } from "../../src/shared/process-runner.ts";
import { fakeGh } from "./fake-gh.ts";
import { gitEnvironment } from "./git-sandbox.ts";
import { sessionOptions } from "./session-parts.ts";

export const softwareId = "2025-03-02-1015-example-app";
export const folderId = "2025-03-02-1016-example-house";

interface ProjectPartsOptions {
  readonly sessions?: Partial<SessionManagerOptions>;
  readonly options?: Partial<ProjectWorkOptions>;
}

export interface ProjectParts {
  readonly options: ProjectWorkOptions;
  readonly sessions: SessionManager;
  readonly use: CloneUse;
  readonly pool: ClonePool;
  readonly logged: string[];
  /** The work that nobody awaits. */
  readonly background: Promise<unknown>[];
  /** The folder of the software project. */
  readonly projectPath: string;
  readonly project: () => Project;
  readonly dispose: () => void;
}

/** A vault with a software project that lists `repos`, and a general project. */
export function projectParts(repos: readonly string[], more: ProjectPartsOptions = {}): ProjectParts {
  const root = mkdtempSync(join(tmpdir(), "eva-project-parts-"));
  const vaultPath = join(root, "vault");
  const write = (id: string, text: string): void => {
    mkdirSync(join(vaultPath, "Projects", id), { recursive: true });
    writeFileSync(join(vaultPath, "Projects", id, "AGENTS.md"), text);
  };
  const list = repos.map((url) => `  - ${url}\n`).join("");
  write(softwareId, `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n${list}---\n\n# Example App\n`);
  write(folderId, "---\ncreated: 2025-03-02T10:16\nstatus: active\ntype: general\n---\n\n# Example House\n");
  const logged: string[] = [];
  const background: Promise<unknown>[] = [];
  const sessions = new SessionManager(sessionOptions(root, more.sessions));
  const options: ProjectWorkOptions = {
    sessions,
    projects: () => discoverProjects({ vaultPath, extraRoots: [] }),
    defaultEngine: "claude-code",
    runner: fakeGh(systemProcessRunner),
    gitEnvironment,
    cloneOrigins: new CloneOriginStore(join(root, "clone-origins.json")),
    inBackground: (_, task) => void background.push(task()),
    logger: { log: (level, message) => logged.push(`${level} ${message}`) },
    ...more.options,
  };
  const use = new CloneUse(sessions);
  return {
    options,
    sessions,
    use,
    pool: new ClonePool(options, use),
    logged,
    background,
    projectPath: join(vaultPath, "Projects", softwareId),
    project: () => findProject(options.projects, softwareId),
    dispose: () => rmSync(root, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 }),
  };
}
