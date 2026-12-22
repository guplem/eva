/** The messages that wait for a turn of a chat, and who sent them. They run together as one turn (lesson 51). */
import type { MessageOrigin } from "../../shared/events.ts";
import type { ProjectReport } from "../../shared/project-report.ts";
import type { Redactor } from "../../shared/redaction.ts";

export interface PendingBatch {
  readonly texts: string[];
  /** The messages that people and Eva sent, for the front ends. A follow-up of the mode is no message. */
  readonly messages: ({ readonly text: string; readonly origin: MessageOrigin } & MessageOptions)[];
  /** The result of this batch's own turn, kept in memory: the record can fail to save. */
  readonly outcome: TurnResult;
  readonly done: Promise<void>;
  readonly resolve: () => void;
}

/** What a message carries besides its text. */
export interface MessageOptions {
  /** The facts of a project work result. The batch keeps them redacted. */
  readonly projectReport?: ProjectReport;
  /** Eva sends the person's own words again, as a retry does, so the message stays the person's. */
  readonly fromPerson?: boolean;
  /** The stored sender of a turn that a retry sends again. A message alone in its turn keeps it. */
  readonly sender?: TurnSender;
  /** The id that a front end sent with the message, so it knows its own message in the turn (#804). */
  readonly clientId?: string;
}

/** Who sent the messages of a turn, for the record. */
export interface TurnSender {
  readonly fromEva: boolean;
  readonly projectReports: ProjectReport[];
  /** Already redacted. */
  readonly personText: string | null;
}

export interface TurnResult {
  /** The failure reason of the turn, or null when it finished or has not run. */
  failure: string | null;
  /** The person stopped the turn. */
  stopped: boolean;
}

export function createBatch(): PendingBatch {
  let resolve: () => void = () => undefined;
  const done = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { texts: [], messages: [], outcome: { failure: null, stopped: false }, done, resolve };
}

/** Who sent the messages of a batch. A follow-up of the mode has no message, so Eva sent all of it. */
export function senderOf(batch: PendingBatch, redactor: Redactor): TurnSender {
  const [only] = batch.messages;
  if (only?.sender !== undefined && batch.messages.length === 1 && batch.texts.length === 1) return only.sender;
  const fromEva = (message: PendingBatch["messages"][number]): boolean =>
    message.origin === "eva" && message.fromPerson !== true;
  const personTexts = batch.messages.filter((message) => !fromEva(message)).map((message) => message.text);
  // A follow-up of the mode is a text with no message, and Eva wrote it.
  const evaParts = batch.texts.length - personTexts.length;
  const mixed = evaParts > 0 && personTexts.length > 0;
  return {
    fromEva: personTexts.length === 0,
    projectReports: batch.messages.flatMap((message) => message.projectReport ?? []),
    personText: mixed ? redactor.redact(personTexts.join("\n\n")) : null,
  };
}

/** Every text of a result, as the same values are redacted in the message text. */
export function redactReport(report: ProjectReport, redactor: Redactor): ProjectReport {
  const redact = (text: string): string => redactor.redact(text);
  return {
    ...report,
    projectId: redact(report.projectId),
    projectTitle: redact(report.projectTitle),
    request: redact(report.request),
    clone: report.clone === null ? null : redact(report.clone),
    repositories: report.repositories.map((repository) => ({
      ...repository,
      name: redact(repository.name),
      branch: repository.branch === null ? null : redact(repository.branch),
    })),
    result: redact(report.result),
  };
}
