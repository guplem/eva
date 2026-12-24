import type { SessionEvent } from "../../shared/events.ts";
import type { ModelAlias, SessionMode } from "../../shared/engine-port.ts";
import type { Logger } from "../../shared/logger.ts";
import type { ChatNotifications } from "../alerts/chat-notifications.ts";
import type { NewChatInput } from "../projects/project-work.ts";
import type { RunAnswer, ScheduledChatStarter } from "../things/eva-work-runner.ts";
import type { ChatDefaults } from "./session-creation.ts";
import type { SessionManager } from "./session-manager.ts";
import type { SessionRecord } from "./session-store.ts";

export interface ScheduledChatsOptions {
  readonly sessions: Pick<SessionManager, "get" | "sendWithResult" | "setModel" | "setEffort" | "delete">;
  readonly createAssistant: (input: NewChatInput) => SessionRecord;
  /** The model and effort from Settings for a new chat of a mode. */
  readonly chatDefaults: (mode: SessionMode) => ChatDefaults;
  readonly notifications: Pick<ChatNotifications, "holdRun" | "endRun">;
  readonly logger?: Logger;
}

/** The chats of the runs of Eva's work: each run with a prompt gets a fresh chat (#1415). */
export class ScheduledChats implements ScheduledChatStarter {
  private readonly options: ScheduledChatsOptions;
  /** The scheduled runs that are going on, and whether the person wrote in their chat meanwhile. */
  private readonly scheduledRuns: Map<string, boolean>;

  constructor(options: ScheduledChatsOptions) {
    this.options = options;
    this.scheduledRuns = new Map();
  }

  /** Starts the fresh chat of a run, named after its Thing. */
  createChat(name: string, model: ModelAlias | undefined): string {
    return this.options.createAssistant({
      source: "schedule",
      ...(model === undefined ? {} : { model }),
      title: name,
    }).id;
  }

  /** Sends the prompt of the run, and holds the push of the chat until the run ends. */
  send(sessionId: string, prompt: string): Promise<string | null> {
    this.scheduledRuns.set(sessionId, false);
    this.options.notifications.holdRun(sessionId);
    return this.options.sessions.sendWithResult(sessionId, prompt, "schedule");
  }

  /** The whole answer of the run, whether it did anything, and whether the person wrote in its chat meanwhile. */
  answerOf(sessionId: string): RunAnswer {
    // A scheduled run has a fresh chat, so each of its turns belongs to the run.
    const { turns } = this.options.sessions.get(sessionId);
    return {
      text: turns.map((turn) => turn.answerText).join("\n\n"),
      personWrote: this.scheduledRuns.get(sessionId) === true,
      worked: turns.some((turn) => turn.answerText.trim() !== "" || turn.toolCount > 0 || turn.taskCount > 0),
    };
  }

  /** Ends the run. `deliver` false: a run that reaches nobody, so its push goes nowhere and its chat goes. */
  endRun(sessionId: string, deliver: boolean): void {
    this.scheduledRuns.delete(sessionId);
    this.options.notifications.endRun(sessionId, deliver);
    if (deliver) {
      this.useChatDefaults(sessionId);
      return;
    }
    // A run that reaches nobody leaves nothing behind. A chat that cannot go stays, and still sends nothing.
    try {
      this.options.sessions.delete(sessionId);
    } catch (error) {
      this.options.logger?.log("warn", "Eva could not delete the chat of a quiet scheduled run.", {
        sessionId,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Someone who writes during a run waits for its answer, so the run is never quiet (#687). */
  noteMessage(event: SessionEvent): void {
    if (event.kind === "message_received" && event.origin !== "schedule" && event.origin !== "eva")
      if (this.scheduledRuns.has(event.sessionId)) this.scheduledRuns.set(event.sessionId, true);
  }

  /**
   * A run of Eva's work ended. The model of the Thing fits its cheap check, but the person's reply is a
   * real conversation, so it gets the model and effort of a new chat (#1260).
   */
  private useChatDefaults(sessionId: string): void {
    try {
      const defaults = this.options.chatDefaults(this.options.sessions.get(sessionId).mode);
      if (this.options.sessions.get(sessionId).modelAlias !== defaults.model)
        this.options.sessions.setModel(sessionId, defaults.model);
      this.options.sessions.setEffort(sessionId, defaults.effort);
    } catch (error) {
      // The chat is gone, or the person's reply already runs: it keeps the model it has.
      this.options.logger?.log("warn", "Eva could not give a scheduled chat the default model.", {
        sessionId,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
