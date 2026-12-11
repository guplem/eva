/**
 * The engine port: what the core asks of an engine adapter (Claude Code, pi). The core
 * never imports an adapter; `src/main.ts` passes the adapters in.
 */
import type { ContextPart, EngineContextInput } from "./chat-context.ts";
import type { ApprovalQuestion, EngineEventPayload, QuestionAnswers } from "./events.ts";
import type { OutwardActionCategory, OutwardActionLevels } from "./outward-actions.ts";
import type { EnginePermissions, PermissionContext } from "./permissions.ts";

export type EngineName = "claude-code" | "pi";
export type SessionMode = "assistant" | "project";
/**
 * What a turn runs as. A model call is one question with one answer, outside every chat: no tools,
 * no settings, no context files and no saved session. It is no session mode, so no record stores it.
 */
export type TurnMode = SessionMode | "model-call";
/**
 * The model tiers, stored by alias (lesson 121). Claude Code runs the newest model of each family;
 * pi runs the model that the settings name for the tier.
 */
export const modelAliases = ["opus", "sonnet", "haiku"] as const;
export type ModelAlias = (typeof modelAliases)[number];
/** How much the model reasons before it answers. */
export const effortLevels = ["low", "medium", "high", "xhigh", "max"] as const;
export type EffortLevel = (typeof effortLevels)[number];

const tierNames: Readonly<Record<ModelAlias, string>> = { opus: "Smart", sonnet: "Balanced", haiku: "Fast" };

/** The name that every front end shows for a model alias. */
export function modelTierName(model: ModelAlias): string {
  return tierNames[model];
}

/** Claude Code's Haiku takes no effort level, so Eva sends none and offers none. */
export function takesEffort(engine: EngineName, model: ModelAlias): boolean {
  return !(engine === "claude-code" && model === "haiku");
}

/** Where the turn's history comes from. */
export type TurnHistory =
  /** A new conversation with an id that Eva chose before the turn (lesson 44). */
  | { readonly kind: "new"; readonly engineSessionId: string }
  /** Continue an existing conversation. */
  | { readonly kind: "continue"; readonly engineSessionId: string }
  /** A new branch of an existing conversation, up to and including one message. */
  | { readonly kind: "fork"; readonly fromEngineSessionId: string; readonly atMessageId: string };

export interface ApprovalRequest {
  readonly requestId: string;
  readonly toolName: string;
  readonly summary: string;
  /** The outward action categories on Ask that caused the question. Absent for any other question. */
  readonly categories?: readonly OutwardActionCategory[];
}

export type ApprovalAnswer = "allow" | "deny";

/** `declined`: the person chose not to answer. `expired`: nobody answered in time, or the turn stopped. */
export type QuestionsOutcome = QuestionAnswers | "declined" | "expired";

/** A local MCP server that the engine starts for the turn, such as the Google tools. */
export interface McpServerSpec {
  readonly command: string;
  readonly args: readonly string[];
  /** The whole environment of the server process (lesson 96). */
  readonly environment: Readonly<Record<string, string>>;
}

/** The file wall of a Project chat (#711). */
export interface FileWall {
  /** The clone folder of a chat in a clone, or the project folder of a specialist chat. */
  readonly area: string;
  /** The vault, each extra project root and Eva's instance folder: no tool and no shell command opens them, but the area. */
  readonly closed: readonly string[];
  /** Folders inside a closed one that a shell command may still read, such as the git login that a push needs. */
  readonly readable: readonly string[];
  /**
   * Folders that the file tools and the shell read but never write, even inside a closed one, such
   * as a clone chat's project folder (#774). A closed folder inside one stays closed.
   */
  readonly readOnly?: readonly string[];
  /**
   * False where the system lets no sandbox start inside the sandbox, such as a recent Ubuntu. Claude
   * Code's Unix socket filter needs one, so Eva turns it off there and each command still runs (#760).
   */
  readonly socketFilter: boolean;
  /**
   * True where Eva's start check found that the sandbox library can run, so an engine with no
   * sandbox of its own, such as pi, runs each shell command in it (#759). Absent means false.
   */
  readonly shellSandbox?: boolean;
  /**
   * The folder that holds one package cache folder per area, inside a closed folder (#1149). Only
   * the shell of that area writes its folder. Absent means that the shell gets no package cache.
   */
  readonly cacheRoot?: string;
  /**
   * The folder in `/tmp` that holds one temporary folder per area, and that the wall closes (#1156).
   * Only the shell of that area opens its folder. Absent means that the shell keeps the shared one.
   */
  readonly temporaryRoot?: string;
}

export interface TurnRequest {
  readonly mode: TurnMode;
  readonly history: TurnHistory;
  readonly startFolder: string;
  /**
   * Project mode: the project folder, which the core sets. The engine hides each instruction file
   * of a folder above it, such as the vault's map (#702). Null in every other mode.
   */
  readonly projectFolder: string | null;
  readonly prompt: string;
  readonly model: ModelAlias;
  /**
   * The tier of the chat's turn before, which may still hold the engine's model. Absent for a first
   * turn or a model call. pi keeps a session's model when Eva names none (#552).
   */
  readonly previousModel?: ModelAlias;
  /** Null: the engine keeps its own level, as for a model call or a model with no effort. */
  readonly effort: EffortLevel | null;
  /**
   * Assistant mode: Eva's prompt. Claude Code uses it in place of its own system prompt; pi appends it.
   * Byte-identical every turn (lesson 40). A model call: the caller's prompt, in place of each engine's own.
   */
  readonly appendSystemPrompt: string | null;
  /** Assistant mode: local plugin folders, such as the vault's `.eva/`. */
  readonly pluginFolders: readonly string[];
  /** Assistant mode: the MCP servers that Eva adds. Project mode: none, so the clone's own apply. */
  readonly mcpServers: Readonly<Record<string, McpServerSpec>>;
  /** Project mode: false runs the clone with its hooks and project MCP servers off. */
  readonly trusted: boolean;
  /**
   * Project mode: false turns off the harness's own memory, such as Claude Code's auto memory. That
   * memory stays on one machine, so a specialist keeps its memory in its folder instead (#703).
   */
  readonly harnessMemory: boolean;
  /**
   * Project mode: false turns off the hooks of the folder and of the person's harness config. A
   * specialist works in the vault, where Eva owns the sync (#703). Eva's own callbacks keep working.
   */
  readonly folderHooks: boolean;
  /**
   * Project mode: the chat's own folder, which its file tools and its shell may use, and the folders
   * that the shell may not read, such as the vault (#711). Null: no wall, as for the Assistant.
   */
  readonly fileWall: FileWall | null;
  /** The whole environment of the engine process (lesson 96). */
  readonly environment: Readonly<Record<string, string>>;
  readonly requestApproval: (request: ApprovalRequest) => Promise<ApprovalAnswer>;
  /**
   * Assistant mode: the level of each outward action. The engine calls it at each tool call, so a
   * change in Settings applies from the next call.
   */
  readonly outwardActionLevels: () => OutwardActionLevels;
  /** Shows the model's questions to the person and waits for the answers. */
  readonly askQuestions: (toolName: string, questions: readonly ApprovalQuestion[]) => Promise<QuestionsOutcome>;
  readonly signal: AbortSignal;
}

export interface EnginePort {
  readonly name: EngineName;
  /** Runs one turn. The stream ends with exactly one `turn_finished` or `turn_failed`. */
  runTurn(request: TurnRequest): AsyncIterable<EngineEventPayload>;
  /** What this engine may do in each kind of chat, for Settings. Without it, Settings shows no rules. */
  describePermissions?(context: PermissionContext): EnginePermissions;
  /**
   * The parts of a chat's context that the engine adds by its own rules: its own prompt, its
   * instruction files and its skills, for the chat details. Without it, the details show Eva's parts only.
   */
  describeContext?(input: EngineContextInput): readonly ContextPart[];
  /**
   * Makes the history of an engine session readable from another folder, so a fork there can go on
   * from it (issue 523). False when it could not. An engine that keeps every session in one place
   * needs no such step.
   */
  carryHistory?(input: CarryHistoryInput): boolean;
}

export interface CarryHistoryInput {
  readonly engineSessionId: string;
  readonly toFolder: string;
  /** The environment of the engine's turns, which names its config folder. */
  readonly environment: Readonly<Record<string, string>>;
}

/** The closed folders of every Project chat's wall, and the folders inside them that a shell may read (#711). */
export type WallRoots = Pick<
  FileWall,
  "closed" | "readable" | "readOnly" | "socketFilter" | "shellSandbox" | "cacheRoot" | "temporaryRoot"
>;

/**
 * The line before the message of a turn whose engine lost the chat's history (lesson 46). Each
 * engine starts a fresh conversation then, and the model must not answer as if it knew the rest.
 */
export const lostHistoryPreamble =
  "(The earlier part of this conversation is lost, because the engine no longer has it. Say so if the message refers to it.)\n\n";
