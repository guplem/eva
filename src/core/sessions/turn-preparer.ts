import type { ContextPart, EngineContextInput } from "../../shared/chat-context.ts";
import { chatKind, type ChatKind } from "../../shared/chat-kind.ts";
import type { ApprovalAnswer, FileWall, McpServerSpec } from "../../shared/engine-port.ts";
import type { SessionRecord } from "./session-store.ts";

export interface PreparedTurn {
  readonly startFolder: string;
  /** Project mode: the project folder. The engine hides each instruction file above it (#702). */
  readonly projectFolder: string | null;
  readonly appendSystemPrompt: string | null;
  /** Put before the person's message, such as the local time (lesson 40). */
  readonly messagePrefix: string | null;
  readonly pluginFolders: readonly string[];
  readonly mcpServers: Readonly<Record<string, McpServerSpec>>;
  readonly trusted: boolean;
  /** False turns off the harness's own memory (#703). */
  readonly harnessMemory: boolean;
  /** False turns off the hooks of the folder and of the harness config (#703). */
  readonly folderHooks: boolean;
  /** Project mode: the chat's own folder and the folders that stay closed (#711). */
  readonly fileWall: FileWall | null;
  readonly environment: Readonly<Record<string, string>>;
}

export interface TurnOutcome {
  readonly finished: boolean;
  /** Adds a note of the mode to the turn that ended, such as a data file that breaks a widget's format (#692). */
  readonly addNote: (text: string) => void;
}

/**
 * The answer to a question of a mode. `expired`: nobody answered in time, or the turn stopped.
 * A mode may remember only an answer of the person, never an expired question.
 */
export type PrepareAnswer = ApprovalAnswer | "expired";

/** What a preparer may do during its step: ask the person, as a tool approval does. */
export interface PrepareContext {
  readonly ask: (question: string, detail: string) => Promise<PrepareAnswer>;
}

/** The parts of a chat's context that a mode adds, and what the engine needs to list its own. */
export interface ModeContext {
  readonly parts: readonly ContextPart[];
  readonly engine: EngineContextInput;
}

/** What each mode does around a turn (Assistant: pull, prompt, save, skill runs; Project: trust). */
export interface TurnPreparer {
  prepare(session: SessionRecord, context: PrepareContext): Promise<PreparedTurn>;
  /**
   * The text that the engine gets for a turn's text, such as a chat in a clone, which gets copies
   * in place of vault paths (#706). Eva calls it after `prepare`, while the turn holds the folder.
   * The turn record keeps the text as sent, so a retry runs this again.
   */
  engineMessage?(session: SessionRecord, text: string): string;
  /** The context of the chat's next turn, for the chat details. It changes nothing and asks nobody. */
  describe?(session: SessionRecord): Promise<ModeContext>;
  /** Returns a message to send to the same session as its next turn, or null. */
  afterTurn(session: SessionRecord, outcome: TurnOutcome): Promise<string | null>;
  /**
   * Keeps the files of the chat's folder under the id, and gives false when it cannot (issue 523).
   * Eva calls it while the turn holds the folder, before and after the engine runs.
   */
  snapshot?(session: SessionRecord, id: string): Promise<boolean>;
  /** Brings back the files of a snapshot. Eva calls it while the turn holds the folder. */
  restore?(session: SessionRecord, id: string): Promise<void>;
  /** Deletes the snapshots of a deleted chat. It runs in the background and never throws. */
  forget?(session: SessionRecord, ids: readonly string[]): void;
}

export type TurnPreparers = Readonly<Record<ChatKind, TurnPreparer>>;

export function preparerOf(preparers: TurnPreparers, session: SessionRecord): TurnPreparer {
  return preparers[chatKind(session)];
}
