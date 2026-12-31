/** The chats: their turns, approvals, tasks and unsent texts. */
import { z } from "zod";
import { effortLevels, modelAliases } from "../../../shared/engine-port.ts";
import { EvaError } from "../../../shared/errors.ts";
import { listedSessions, openedSession, recentTurnsWithSteps } from "../session-list.ts";
import { json } from "../json-response.ts";
import { engineSchema } from "../shared-schemas.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

/** A model or an effort. The old `default` of a page from before #550 means the settings' choice for new chats. */
const modelSchema = z
  .enum([...modelAliases, "default"])
  .transform((model) => (model === "default" ? undefined : model));
const effortSchema = z
  .enum([...effortLevels, "default"])
  .transform((effort) => (effort === "default" ? undefined : effort));
const newSessionSchema = z.object({
  mode: z.enum(["assistant", "project"]),
  model: modelSchema.optional(),
  effort: effortSchema.optional(),
  engine: engineSchema.optional(),
  projectId: z.string().min(1).optional(),
  clone: z.string().min(1).optional(),
});
/** `id`: the page names its own message, so it shows the message once when the turn starts (#804). */
const messageSchema = z.object({
  text: z.string().min(1),
  id: z
    .string()
    .regex(/^[\w-]{1,100}$/)
    .optional(),
});
/** Without `files`, a fork stays in the clone of its chat and a retry keeps the files, as before issue 523. */
const forkSchema = z.object({
  atMessageId: z.string().min(1),
  files: z.enum(["snapshot-clone", "clean-clone", "same-clone"]).optional(),
});
/** A step to explain (#963). The page sends it, because a live step is not stored yet. */
const explainStepSchema = z.object({
  kind: z.enum(["command", "tool"]),
  input: z.string().max(200_000),
  output: z.string().max(200_000).optional(),
});
/** `undo` restores the vault files of an Assistant chat (#525). `files` chooses the clone files of a Project chat (#523). */
const retrySchema = z.object({
  turnIndex: z.number().int().min(0),
  undo: z.boolean().default(false),
  files: z.enum(["undo", "keep", "new-clone"]).optional(),
});
const renameSchema = z.object({ title: z.string() });
const forkNameSchema = z.object({ name: z.string() });
const autoRenameSchema = z.object({ target: z.enum(["chat", "fork"]) });
const seenSchema = z.object({ turnCount: z.number().int().min(0) });
/** The bounds keep a wild request small. A real message is far shorter. */
const unsentTextSchema = z.object({
  text: z.string().max(100_000),
  keepEmpty: z.boolean(),
  writer: z.string().regex(/^[\w-]{1,64}$/),
  /** The revision that the page built on, or null when it knew none. */
  base: z.number().int().min(0).nullable(),
});
/** The key of the text of the New chat page, which has no chat yet. The web app uses the same key. */
const newChatTextKey = "new-chat";
/** A chat id, or the key of the New chat page. */
const unsentTextKeySchema = z.string().regex(/^[\w-]{1,128}$/);
/** With `remindAt`, the archived chat comes back at that time (#1521). With `onlyBranch`, the other branches stay (#1589). */
const archiveSchema = z.object({
  archived: z.boolean(),
  remindAt: z.string().max(100).optional(),
  onlyBranch: z.boolean().optional(),
});
/** The core checks that the answers fit the questions. The bounds keep a wild request small. */
const approvalAnswerSchema = z.object({
  answer: z.enum(["allow", "deny", "always"]),
  answers: z
    .array(
      z.object({
        selected: z.array(z.number().int().min(0)).max(20),
        other: z.string().max(10_000).optional(),
      }),
    )
    .max(20)
    .optional(),
});
/** The page to pin beside a chat, or null to unpin (#1130). */
const pinSchema = z.object({ path: z.string().min(1).max(1_000).nullable() });

async function route({ request, url, method, parts, eva }: RouteContext): Promise<Response | null> {
  const isRunning = (id: string): boolean => eva.sessions.isTurnRunning(id);
  if (method === "GET" && url.pathname === "/api/sessions") return json(listedSessions(eva.sessions.list(), isRunning));
  if (
    method === "GET" &&
    parts[0] === "api" &&
    parts[1] === "sessions" &&
    parts[2] !== undefined &&
    parts[3] === undefined
  )
    return json(openedSession(eva.sessions.get(decodeURIComponent(parts[2])), isRunning, recentTurnsWithSteps));
  if (method === "GET" && url.pathname === "/api/approvals") return json(eva.sessions.pendingApprovals());
  if (method === "GET" && url.pathname === "/api/tasks") return json(eva.sessions.backgroundTasks());
  if (method === "GET" && url.pathname === "/api/turns") return json(eva.sessions.runningTurns());
  if (method === "POST" && url.pathname === "/api/sessions") {
    const input = newSessionSchema.parse(await request.json());
    const choices = {
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(input.effort === undefined ? {} : { effort: input.effort }),
      ...(input.engine === undefined ? {} : { engine: input.engine }),
    };
    if (input.mode === "assistant") return json(eva.chats.createAssistant({ source: "web", ...choices }), 201);
    if (input.projectId === undefined) return json({ error: "A Project chat needs a projectId." }, 400);
    const session = await eva.projectWork.createSession({
      projectId: input.projectId,
      source: "web",
      ...choices,
      ...(input.clone === undefined ? {} : { cloneName: input.clone }),
    });
    return json(session, 201);
  }
  if (
    method === "GET" &&
    parts[0] === "api" &&
    parts[1] === "sessions" &&
    parts[2] !== undefined &&
    parts[3] === "steps" &&
    parts[4] !== undefined &&
    parts[5] === undefined
  ) {
    const detail = eva.sessions.stepDetail(decodeURIComponent(parts[2]), decodeURIComponent(parts[4]));
    return json({ input: detail?.input ?? null, output: detail?.output ?? null });
  }
  if (
    method === "GET" &&
    parts[0] === "api" &&
    parts[1] === "sessions" &&
    parts[2] !== undefined &&
    parts[3] === "context" &&
    parts[4] === undefined
  ) {
    return json(await eva.sessions.context(decodeURIComponent(parts[2])));
  }
  if (
    method === "GET" &&
    parts[0] === "api" &&
    parts[1] === "sessions" &&
    parts[2] !== undefined &&
    parts[3] === "retry-undo" &&
    parts[4] === undefined
  ) {
    const turnIndex = z.string().regex(/^\d+$/).transform(Number).parse(url.searchParams.get("turnIndex"));
    return json(await eva.chats.undoPreview(decodeURIComponent(parts[2]), turnIndex));
  }
  if (
    method === "DELETE" &&
    parts[0] === "api" &&
    parts[1] === "sessions" &&
    parts[2] !== undefined &&
    parts[3] === "messages" &&
    parts[4] !== undefined &&
    parts[5] === undefined
  ) {
    const sessionId = decodeURIComponent(parts[2]);
    eva.sessions.get(sessionId);
    return json({ withdrawn: eva.sessions.withdraw(sessionId, decodeURIComponent(parts[4])) });
  }
  if (
    method === "DELETE" &&
    parts[0] === "api" &&
    parts[1] === "sessions" &&
    parts[2] !== undefined &&
    parts[3] === undefined
  ) {
    return json({ deleted: eva.sessions.delete(decodeURIComponent(parts[2])) });
  }
  if (method === "POST" && parts[0] === "api" && parts[1] === "sessions" && parts[2] !== undefined) {
    const sessionId = decodeURIComponent(parts[2]);
    const action = parts[3];
    if (action === "messages") {
      const { text, id } = messageSchema.parse(await request.json());
      // A page that lost the answer sends the message again (#945). Eva checked it at its first send, and its turn
      // can have moved a file that it names since. When a turn shows it already, the page drops its copy.
      const known = id !== undefined && eva.sessions.knowsClientId(sessionId, id);
      // Before the 202: a gone or refused file must stop the message, and the person must hear why.
      if (!known) eva.chats.checkMessage(sessionId, text);
      const repeat = known && eva.sessions.startedClientId(sessionId, id);
      void eva.sessions.send(sessionId, text, "api", id === undefined ? {} : { clientId: id });
      return json({ accepted: true, repeat }, 202);
    }
    if (action === "fork") {
      const { atMessageId, files } = forkSchema.parse(await request.json());
      return json(await eva.chats.fork(sessionId, atMessageId, files), 201);
    }
    if (action === "explain-step") {
      const result = await eva.explanations.step(sessionId, explainStepSchema.parse(await request.json()));
      return result.ok ? json({ text: result.text }) : json({ error: result.reason }, 502);
    }
    if (action === "summary-chat") return json(await eva.chats.continueFromSummary(sessionId, "web"), 201);
    if (action === "stop") {
      eva.sessions.get(sessionId);
      return json({ stopped: eva.sessions.stop(sessionId) });
    }
    if (action === "retry") {
      const { turnIndex, undo, files } = retrySchema.parse(await request.json());
      return json(
        files === undefined
          ? { session: await eva.chats.retryTurn(sessionId, turnIndex, undo), notice: null }
          : await eva.chats.retry(sessionId, turnIndex, files),
      );
    }
    if (action === "rename") {
      const { title } = renameSchema.parse(await request.json());
      return json(eva.sessions.rename(sessionId, title));
    }
    if (action === "auto-rename") {
      const { target } = autoRenameSchema.parse(await request.json());
      return json(await eva.chats.renameAutomatically(sessionId, target));
    }
    if (action === "fork-name") {
      const { name } = forkNameSchema.parse(await request.json());
      return json(eva.sessions.nameFork(sessionId, name));
    }
    if (action === "delete-branch") return json(eva.sessions.deleteBranch(sessionId));
    if (action === "pin") return json(eva.savedPages.pin(sessionId, pinSchema.parse(await request.json()).path));
    if (action === "seen") {
      const { turnCount } = seenSchema.parse(await request.json());
      return json(eva.sessions.markSeen(sessionId, turnCount));
    }
    if (action === "unread") return json(eva.sessions.markUnread(sessionId));
    if (action === "archive") {
      const { archived, remindAt, onlyBranch } = archiveSchema.parse(await request.json());
      if (onlyBranch === true) return json(eva.sessions.setBranchArchived(sessionId, archived, remindAt ?? null));
      return json(eva.sessions.setArchived(sessionId, archived, remindAt ?? null));
    }
    if (action === "model") {
      const { model } = z.object({ model: modelSchema }).parse(await request.json());
      return json(
        eva.sessions.setModel(sessionId, model ?? eva.chats.defaults(eva.sessions.get(sessionId).mode).model),
      );
    }
    if (action === "effort") {
      const { effort } = z.object({ effort: effortSchema }).parse(await request.json());
      return json(
        eva.sessions.setEffort(sessionId, effort ?? eva.chats.defaults(eva.sessions.get(sessionId).mode).effort),
      );
    }
    if (action === "engine") {
      const { engine } = z.object({ engine: engineSchema }).parse(await request.json());
      return json(eva.sessions.setEngine(sessionId, engine));
    }
  }
  if (method === "GET" && url.pathname === "/api/unsent-texts") return json(eva.unsentTexts.list());
  if (method === "PUT" && url.pathname.startsWith("/api/unsent-texts/")) {
    const key = unsentTextKeySchema.parse(decodeURIComponent(url.pathname.slice("/api/unsent-texts/".length)));
    const { text, keepEmpty, writer, base } = unsentTextSchema.parse(await request.json());
    // A late write of a deleted chat, such as at a page hide, must leave no text behind: an unknown chat answers 404.
    if (key !== newChatTextKey) eva.sessions.get(key);
    return json(eva.unsentTexts.set(key, text, keepEmpty, writer, base));
  }
  if (
    method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "approvals" &&
    parts[3] === "explain" &&
    parts.length === 4
  ) {
    const result = await eva.explanations.approval(decodeURIComponent(parts[2] ?? ""));
    return result.ok ? json({ text: result.text }) : json({ error: result.reason }, 502);
  }
  if (method === "POST" && parts[0] === "api" && parts[1] === "approvals" && parts[2] !== undefined) {
    const { answer, answers } = approvalAnswerSchema.parse(await request.json());
    const requestId = decodeURIComponent(parts[2]);
    if (answer === "always") {
      if (answers !== undefined) throw new EvaError("approval_invalid", "Do not ask again takes no answers.");
      eva.chats.allowApprovalAlways(requestId);
      return new Response(null, { status: 204 });
    }
    // zod gives an absent text as undefined, and the core type has no undefined value.
    const fitted = answers?.map(({ selected, other }) => (other === undefined ? { selected } : { selected, other }));
    eva.sessions.answerApproval(requestId, answer, fitted);
    return new Response(null, { status: 204 });
  }
  return null;
}

/** Routes that wait for a model, or for a new clone. */
function waitsLong(path: string, method: string): boolean {
  return (
    // A summary waits for a model, and a Project chat may wait for a new clone.
    path.endsWith("/summary-chat") ||
    path.endsWith("/auto-rename") ||
    path.endsWith("/explain-step") ||
    (path.startsWith("/api/approvals/") && path.endsWith("/explain")) ||
    // A fork or a retry of a Project chat may wait for a new clone and a summary (issue 523).
    (path.startsWith("/api/sessions/") && /\/(fork|retry)$/.test(path)) ||
    // A new Project chat may wait for a new clone, and a clone may take 10 minutes (#1076).
    (method === "POST" && path === "/api/sessions")
  );
}

export const sessionRoutes: RouteModule = { route, waitsLong };
