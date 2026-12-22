import type { EffortLevel, EngineName, ModelAlias } from "../../shared/engine-port.ts";
import { EvaError } from "../../shared/errors.ts";
import type { SessionManager } from "../sessions/session-manager.ts";
import type { SessionRecord } from "../sessions/session-store.ts";
import type { Project } from "./project-catalog.ts";

export interface FolderChatOptions {
  readonly sessions: Pick<SessionManager, "createSession">;
  readonly defaultEngine: EngineName;
}

export interface FolderChatInput {
  readonly source: SessionRecord["source"];
  readonly engine?: EngineName;
  readonly model?: ModelAlias;
  readonly effort?: EffortLevel;
  readonly reportsTo?: string;
}

/**
 * A chat in the folder of a general project or a specialist (#703, #768). It has no clone: it
 * saves its work in the vault. Only the vault reaches the person's other machines, so such a
 * project elsewhere gets no chat.
 */
export function openFolderChat(options: FolderChatOptions, project: Project, input: FolderChatInput): SessionRecord {
  if (project.vaultFolder === null)
    throw new EvaError(
      "project_invalid",
      `${project.title} is outside the vault, so Eva cannot sync it. Move it to the vault's Projects folder.`,
    );
  return options.sessions.createSession({
    mode: "project",
    engine: input.engine ?? options.defaultEngine,
    ...(input.model === undefined ? {} : { model: input.model }),
    ...(input.effort === undefined ? {} : { effort: input.effort }),
    startFolder: project.path,
    source: input.source,
    projectId: project.id,
    ...(input.reportsTo === undefined ? {} : { reportsTo: input.reportsTo }),
  });
}
