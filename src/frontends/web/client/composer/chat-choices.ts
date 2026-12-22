/** What the message box knows of its chat, and how its chip changes the engine, the model and the effort. */
import type { EffortLevel, EngineName, ModelAlias } from "../../../../shared/engine-port.ts";
import { api, type SessionRecord } from "../api/api.ts";

/**
 * What the composer shows of a chat. A new chat has no record until its first message, so it has
 * no id and no clone yet, and takes no file of a clone.
 */
export type ComposerChat = Pick<SessionRecord, "engine" | "modelAlias" | "effort" | "mode" | "parentId" | "turns"> &
  Partial<Pick<SessionRecord, "firstMessageDraft" | "id" | "clone">>;

/** How the chip changes the engine of a chat that has no turn yet, and the model and effort of any chat. */
export interface ChatChoices {
  readonly setEngine: (engine: EngineName) => Promise<unknown>;
  readonly setModel: (model: ModelAlias) => Promise<unknown>;
  readonly setEffort: (effort: EffortLevel) => Promise<unknown>;
}

/** The choices of a chat that has a record: the server keeps them. */
export function storedChoices(sessionId: string): ChatChoices {
  return {
    setEngine: (engine) => api.setEngine(sessionId, engine),
    setModel: (model) => api.setModel(sessionId, model),
    setEffort: (effort) => api.setEffort(sessionId, effort),
  };
}
