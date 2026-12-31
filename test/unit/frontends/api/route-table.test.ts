/**
 * Every route behind the login: which core call it reaches, its status code, and whether it turns
 * off the idle limit. Each module has its own route file, so this table also proves that no module
 * takes a route of another one. The other files of this folder test what the routes answer.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Eva } from "../../../../src/core/eva.ts";
import { startLocalApi, type LocalApi } from "../../../../src/frontends/api/local-api.ts";

type Fetch = (request: Request, server: { timeout: (request: Request, seconds: number) => void }) => Promise<Response>;

const token = "route-table-token";
const file = { name: "a.txt", bytes: new Uint8Array([1]), zip: false };
/** The answers that a route reads. Every other call answers an empty object. */
const answers: Readonly<Record<string, unknown>> = {
  "deviceLogins.attachApprover": () => undefined,
  "deviceLogins.onForget": () => undefined,
  "sessions.list": [],
  "sessions.get": { id: "s1", mode: "assistant", turns: [] },
  "sessions.knowsClientId": false,
  "explanations.step": { ok: true, text: "" },
  "explanations.approval": { ok: true, text: "" },
  "composerMenu.runTextAction": { ok: true, text: "" },
  "deviceLogins.list": [],
  "deviceLogins.waitingFor": [],
  "life.entities": [],
  "files.view": file,
  "files.download": file,
  "files.thumbnail": file,
  "voice.speakText": new Uint8Array([1]),
  "encryption.readFile": { kind: "text", text: "", version: "v" },
  "chats.defaults": { model: "opus", effort: "high" },
};
const parts = [
  "sessions",
  "deviceLogins",
  "encryption",
  "composerMenu",
  "assistantRules",
  "chatNames",
  "unsentTexts",
  "tools",
  "voice",
  "voice.models",
  "voice.speechVoices",
  "updates",
  "engineUpdates",
  "phoneAccess",
  "widgets",
  "pages",
  "files",
  "savedPages",
  "life",
  "facts",
  "projects",
  "projectWork",
  "vault",
  "google",
  "github",
  "settings",
  "engineLogins",
  "trust",
  "checks",
  "setup",
  "problems",
  "push",
  "location",
  "chats",
  "explanations",
  "things",
  "thingCalendar",
  "hub",
  "templateParts",
  "vaultPlaces",
  "vaultUpgrades",
];
let calls: string[] = [];
let longRequests = 0;

function recorder(prefix: string): unknown {
  return new Proxy(
    {},
    {
      get: (_target, name) => {
        const path = `${prefix}${String(name)}`;
        if (parts.includes(path)) return recorder(`${path}.`);
        return () => {
          calls.push(path);
          return answers[path] ?? {};
        };
      },
    },
  );
}

let handle: Fetch;
let api: LocalApi;

beforeAll(() => {
  const serve = spyOn(Bun, "serve").mockImplementation(((options: { fetch: Fetch }) => {
    handle = options.fetch;
    return { port: 1, stop: () => Promise.resolve() };
  }) as unknown as typeof Bun.serve);
  try {
    const eva = recorder("") as Eva;
    api = startLocalApi({ eva, port: 0, token, extraHosts: [], allowedTailscaleIdentities: [] });
  } finally {
    serve.mockRestore();
  }
});
afterAll(() => api.stop());
beforeEach(() => {
  calls = [];
  longRequests = 0;
});

async function ask(method: string, path: string, body?: unknown): Promise<Response> {
  const request = new Request(`http://127.0.0.1${path}`, {
    method,
    headers: { host: "127.0.0.1", authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return handle(request, {
    timeout: (_request, seconds) => {
      expect(seconds).toBe(0);
      longRequests++;
    },
  });
}

const project = { name: "a", description: "", status: "active", tags: [], drive: false };
const theme = { scheme: "dark" };
const change = { reference: "a", form: {} };

/** Method, path, body, status, core calls in order. `long`: the route turns off the idle limit. */
type Row = readonly [method: string, path: string, body: unknown, status: number, calls: string, long?: "long"];
const none = undefined;
const rows: readonly Row[] = [
  // instance
  ["GET", "/api/status", none, 200, "status"],
  ["POST", "/api/hub", none, 200, "becomeHub"],
  ["GET", "/api/computers", none, 200, "hub.computers"],
  ["POST", "/api/restart", none, 202, "restart"],
  ["POST", "/api/checks/vault", none, 200, "checks.run", "long"],
  ["POST", "/api/checks/other", none, 404, "", "long"],
  // updates
  ["GET", "/api/versions", none, 200, "tools.versions"],
  ["GET", "/api/versions/latest", none, 200, "tools.latest"],
  ["GET", "/api/update", none, 200, "updates.status", "long"],
  ["POST", "/api/update", none, 200, "updates.updateNow", "long"],
  ["POST", "/api/update/check", none, 200, "updates.check"],
  ["POST", "/api/update/check", { ifStale: true }, 200, "updates.checkIfStale"],
  ["GET", "/api/update/changelog", none, 200, "updates.changelog"],
  ["GET", "/api/update/engine", none, 200, "engineUpdates.status"],
  ["POST", "/api/update/engine", none, 200, "engineUpdates.updateNow"],
  // sessions
  ["GET", "/api/sessions", none, 200, "sessions.list"],
  ["POST", "/api/sessions", { mode: "assistant" }, 201, "chats.createAssistant", "long"],
  ["POST", "/api/sessions", { mode: "project", projectId: "p" }, 201, "projectWork.createSession", "long"],
  ["GET", "/api/sessions/s1", none, 200, "sessions.get sessions.isTurnRunning"],
  ["DELETE", "/api/sessions/s1", none, 200, "sessions.delete"],
  ["GET", "/api/sessions/s1/steps/t1", none, 200, "sessions.stepDetail"],
  ["GET", "/api/sessions/s1/context", none, 200, "sessions.context"],
  ["GET", "/api/sessions/s1/retry-undo?turnIndex=0", none, 200, "chats.undoPreview"],
  ["DELETE", "/api/sessions/s1/messages/m1", none, 200, "sessions.get sessions.withdraw"],
  ["POST", "/api/sessions/s1/messages", { text: "a" }, 202, "chats.checkMessage sessions.send"],
  ["POST", "/api/sessions/s1/fork", { atMessageId: "m" }, 201, "chats.fork", "long"],
  ["POST", "/api/sessions/s1/explain-step", { kind: "tool", input: "" }, 200, "explanations.step", "long"],
  ["POST", "/api/sessions/s1/summary-chat", none, 201, "chats.continueFromSummary", "long"],
  ["POST", "/api/sessions/s1/stop", none, 200, "sessions.get sessions.stop"],
  ["POST", "/api/sessions/s1/retry", { turnIndex: 0 }, 200, "chats.retryTurn", "long"],
  ["POST", "/api/sessions/s1/retry", { turnIndex: 0, files: "keep" }, 200, "chats.retry", "long"],
  ["POST", "/api/sessions/s1/rename", { title: "a" }, 200, "sessions.rename"],
  ["POST", "/api/sessions/s1/auto-rename", { target: "chat" }, 200, "chats.renameAutomatically", "long"],
  ["POST", "/api/sessions/s1/fork-name", { name: "a" }, 200, "sessions.nameFork"],
  ["POST", "/api/sessions/s1/delete-branch", none, 200, "sessions.deleteBranch"],
  ["POST", "/api/sessions/s1/pin", { path: null }, 200, "savedPages.pin"],
  ["POST", "/api/sessions/s1/seen", { turnCount: 0 }, 200, "sessions.markSeen"],
  ["POST", "/api/sessions/s1/unread", none, 200, "sessions.markUnread"],
  ["POST", "/api/sessions/s1/archive", { archived: true }, 200, "sessions.setArchived"],
  [
    "POST",
    "/api/sessions/s1/archive",
    { archived: true, remindAt: "2026-10-14T10:30:00Z" },
    200,
    "sessions.setArchived",
  ],
  ["POST", "/api/sessions/s1/archive", { archived: true, onlyBranch: true }, 200, "sessions.setBranchArchived"],
  ["POST", "/api/sessions/s1/model", { model: "opus" }, 200, "sessions.setModel"],
  ["POST", "/api/sessions/s1/effort", { effort: "default" }, 200, "sessions.get chats.defaults sessions.setEffort"],
  ["POST", "/api/sessions/s1/engine", { engine: "pi" }, 200, "sessions.setEngine"],
  ["GET", "/api/approvals", none, 200, "sessions.pendingApprovals"],
  ["POST", "/api/approvals/a1", { answer: "allow" }, 204, "sessions.answerApproval"],
  ["POST", "/api/approvals/a1", { answer: "always" }, 204, "chats.allowApprovalAlways"],
  ["POST", "/api/approvals/a1/explain", none, 200, "explanations.approval", "long"],
  ["GET", "/api/tasks", none, 200, "sessions.backgroundTasks"],
  ["GET", "/api/turns", none, 200, "sessions.runningTurns"],
  ["GET", "/api/unsent-texts", none, 200, "unsentTexts.list"],
  [
    "PUT",
    "/api/unsent-texts/new-chat",
    { text: "", keepEmpty: false, writer: "w", base: null },
    200,
    "unsentTexts.set",
  ],
  // projects
  ["GET", "/api/projects", none, 200, "projects.list"],
  ["POST", "/api/projects", project, 201, "projects.create", "long"],
  ["POST", "/api/projects/p/work", { request: "a" }, 202, "projectWork.start", "long"],
  ["GET", "/api/projects/p/setup", none, 200, "projectWork.repositorySetup"],
  ["PUT", "/api/projects/p/setup/type", { repository: "a", type: "standard" }, 200, "projectWork.setRepositoryType"],
  ["POST", "/api/projects/p/setup/fix", { repository: "a", items: null }, 200, "projectWork.fixRepository", "long"],
  ["GET", "/api/projects/p/file", none, 200, "projectWork.projectFile"],
  ["PUT", "/api/projects/p/file", { version: "v", text: "" }, 200, "projectWork.saveProjectFile"],
  [
    "PUT",
    "/api/projects/p/details",
    { version: "v", title: "", status: null, tags: [], repos: [] },
    200,
    "projectWork.saveProjectDetails",
  ],
  ["GET", "/api/projects/p/clones", none, 200, "projectWork.clones"],
  ["POST", "/api/projects/p/clones", none, 201, "projectWork.newClone", "long"],
  ["DELETE", "/api/projects/p/clones/clone-0", none, 200, "projectWork.deleteClone"],
  ["POST", "/api/projects/p/clones/fetch", none, 200, "projectWork.fetchClones", "long"],
  ["POST", "/api/projects/p/clones/pull", none, 200, "projectWork.pullClones", "long"],
  ["POST", "/api/projects/p/clones/clone-0/repos/r/pull", none, 200, "projectWork.pullClone", "long"],
  ["POST", "/api/projects/p/clones/clone-0/repos/r/push", {}, 200, "projectWork.pushClone", "long"],
  // voice
  ["POST", "/api/transcribe", none, 200, "voice.transcribeNote"],
  ["GET", "/api/transcribe/progress?note=n", none, 200, "voice.noteWait"],
  ["POST", "/api/voice-notes/install", none, 200, "voice.installNotes", "long"],
  ["GET", "/api/voice-models", none, 200, "voice.models.list"],
  ["POST", "/api/voice-models/small", none, 200, "voice.models.choose"],
  ["DELETE", "/api/voice-models/small", none, 200, "voice.models.remove"],
  ["POST", "/api/speech", { text: "a" }, 200, "voice.speakText", "long"],
  ["POST", "/api/speech/install", none, 200, "voice.installReadAloud", "long"],
  ["GET", "/api/speech-voices", none, 200, "voice.speechVoices.list"],
  ["POST", "/api/speech-voices/v", none, 200, "voice.speechVoices.choose"],
  ["DELETE", "/api/speech-voices/v", none, 200, "voice.speechVoices.remove"],
  // files
  ["POST", "/api/files/received?name=a.txt", none, 201, "files.receive"],
  ["GET", "/api/files", none, 200, "files.browse"],
  ["PUT", "/api/files", { path: "a", version: "v", text: "" }, 200, "files.save"],
  ["GET", "/api/files/search", none, 200, "files.search"],
  ["GET", "/api/files/backlinks", none, 200, "files.backlinks"],
  ["POST", "/api/files/existing", { paths: [] }, 200, "files.existing"],
  ["GET", "/vault/a.txt", none, 200, "files.view"],
  ["GET", "/api/files/download", none, 200, "files.download"],
  ["GET", "/api/files/thumbnail", none, 200, "files.thumbnail"],
  ["GET", "/api/files/favorites", none, 200, "files.favorites"],
  ["PUT", "/api/files/favorites", { path: "a", favorite: true }, 200, "files.setFavorite"],
  ["POST", "/api/files/rename", { path: "a", name: "b" }, 200, "files.rename"],
  ["POST", "/api/files/new", { folder: "", name: "b", kind: "file" }, 201, "files.create"],
  ["POST", "/api/files/delete", { path: "a" }, 200, "files.delete"],
  ["POST", "/api/files/duplicate", { path: "a" }, 201, "files.duplicate"],
  // life
  ["GET", "/api/life/objects", none, 200, "life.entities"],
  ["GET", "/api/life/objects/a", none, 200, "life.entity"],
  ["GET", "/api/life/other", none, 404, ""],
  // settings
  ["GET", "/api/settings", none, 200, "settings.public"],
  ["PUT", "/api/settings", {}, 200, "settings.update"],
  ["GET", "/api/settings/setup", none, 200, "setup.state"],
  ["GET", "/api/trust", none, 200, "trust.overview"],
  ["GET", "/api/permissions", none, 200, "settings.permissions"],
  ["DELETE", "/api/trust/answers", { url: "a" }, 200, "trust.forget"],
  ["PUT", "/api/secrets/githubToken", { value: "" }, 200, "settings.saveSecret"],
  ["DELETE", "/api/secrets/githubToken", none, 200, "settings.saveSecret"],
  ["PUT", "/api/secrets/localApiToken", { value: "" }, 404, ""],
  ["GET", "/api/chat-names", none, 200, "chatNames.rules chatNames.enabled"],
  ["PUT", "/api/chat-names", { rules: "" }, 200, "chatNames.saveRules chatNames.rules chatNames.enabled"],
  ["GET", "/api/assistant-rules", none, 200, "assistantRules.read"],
  ["PUT", "/api/assistant-rules", { version: "v", text: "" }, 200, "assistantRules.save"],
  ["POST", "/api/assistant-rules/restore", { version: "v", backup: true }, 200, "assistantRules.restoreDefault"],
  // composer menu
  ["GET", "/api/composer-menu", none, 200, "composerMenu.list"],
  [
    "PUT",
    "/api/composer-menu/text-actions",
    { name: "a", model: "opus", prompt: "" },
    200,
    "composerMenu.saveTextAction composerMenu.list",
  ],
  ["DELETE", "/api/composer-menu/text-actions", { name: "a" }, 200, "composerMenu.removeTextAction composerMenu.list"],
  [
    "POST",
    "/api/composer-menu/text-actions/run",
    { name: "a", engine: "pi", text: "" },
    200,
    "composerMenu.runTextAction",
  ],
  [
    "PUT",
    "/api/composer-menu/saved-prompts",
    { name: "a", text: "" },
    200,
    "composerMenu.savePrompt composerMenu.list",
  ],
  ["DELETE", "/api/composer-menu/saved-prompts", { name: "a" }, 200, "composerMenu.removePrompt composerMenu.list"],
  // logins
  ["POST", "/api/google/login", none, 200, "google.startLogin", "long"],
  ["DELETE", "/api/google/login", none, 200, "google.logOut", "long"],
  ["POST", "/api/google/login/finish", { address: "a" }, 200, "google.finishLogin", "long"],
  ["POST", "/api/github/login", none, 200, "github.startLogin", "long"],
  ["POST", "/api/github/login/finish", none, 200, "github.finishLogin", "long"],
  // engines
  ["POST", "/api/engines/claude-code/login", none, 200, "engineLogins.startClaude"],
  ["POST", "/api/engines/claude-code/login/finish", { code: "a" }, 200, "engineLogins.finishClaude"],
  ["GET", "/api/engines/pi/models", none, 200, "engineLogins.piModels"],
  ["GET", "/api/engines/pi/providers", none, 200, "engineLogins.piProviders"],
  ["DELETE", "/api/engines/pi/providers/a", none, 200, "engineLogins.logOutOfPi"],
  ["GET", "/api/engines/pi/login", none, 200, "engineLogins.piState"],
  ["POST", "/api/engines/pi/login", { provider: "a", method: "oauth" }, 200, "engineLogins.startPi"],
  ["DELETE", "/api/engines/pi/login", none, 200, "engineLogins.stopPi engineLogins.piState"],
  ["POST", "/api/engines/pi/login/answer", { text: "" }, 200, "engineLogins.answerPi"],
  ["POST", "/api/tools/install", { program: "gh" }, 200, "tools.install", "long"],
  // devices
  ["GET", "/api/devices", none, 200, "deviceLogins.list"],
  ["DELETE", "/api/devices", none, 200, "deviceLogins.forgetAll"],
  ["DELETE", "/api/devices/d1", none, 204, "deviceLogins.forgetById"],
  ["POST", "/api/devices/allow", { code: "a" }, 200, "deviceLogins.allowByCode"],
  ["POST", "/api/devices/link", none, 201, "deviceLogins.createLoginLink"],
  ["GET", "/api/devices/requests", none, 200, "deviceLogins.waitingFor"],
  ["POST", "/api/devices/requests/r1", { answer: "allow" }, 204, "deviceLogins.answerAs"],
  ["DELETE", "/api/devices/requests", none, 404, ""],
  ["POST", "/api/remote-access/install", none, 200, "phoneAccess.install"],
  ["POST", "/api/remote-access/sign-in", none, 200, "phoneAccess.signIn"],
  ["POST", "/api/remote-access/other", none, 404, ""],
  // things
  ["GET", "/api/things?folder=a", none, 200, "things.list"],
  ["GET", "/api/things/all", none, 200, "things.search"],
  ["GET", "/api/things/states", none, 200, "things.fileStates"],
  ["GET", "/api/things/thing?ref=a", none, 200, "things.details"],
  ["POST", "/api/things/change", { action: "edit", ...change }, 200, "things.change"],
  ["GET", "/api/things/session", none, 200, "things.session"],
  ["POST", "/api/things/session", { action: "next" }, 200, "things.changeSession"],
  ["POST", "/api/things/changed", { paths: [] }, 202, "things.reportChanged"],
  ["POST", "/api/things/calendar-answer", { thingId: "t", answer: "clear" }, 200, "thingCalendar.answer status"],
  // alerts
  ["POST", "/api/problems/hide", { key: "a" }, 200, "problems.hide status"],
  ["POST", "/api/problems/hide", { key: "a", until: "2026-10-14T10:30:00Z" }, 200, "problems.snooze status"],
  ["POST", "/api/problems/show", { key: "a" }, 200, "problems.show status"],
  ["GET", "/api/notifications", none, 200, "problems.history"],
  ["POST", "/api/notifications/read", { all: true }, 200, "problems.markRead"],
  ["GET", "/api/notifications/recent", none, 200, "push.recent"],
  ["POST", "/api/notifications/recent", { endpoint: "e" }, 200, "push.recent"],
  ["GET", "/api/push", none, 200, "push.key push.devices"],
  [
    "POST",
    "/api/push/devices",
    { subscription: { endpoint: "e", keys: { p256dh: "k", auth: "a" } }, label: "l" },
    200,
    "push.subscribe push.devices",
  ],
  ["PATCH", "/api/push/devices", { endpoint: "e", kinds: [] }, 200, "push.setKinds push.devices"],
  ["DELETE", "/api/push/devices", { endpoint: "e" }, 200, "push.unsubscribe push.devices"],
  ["POST", "/api/push/in-view", { pageId: "p", inView: true }, 204, "push.markInView"],
  ["POST", "/api/push/test", none, 204, "push.test"],
  // vault
  ["POST", "/api/vault/sync", none, 200, "vault.syncNow", "long"],
  ["GET", "/api/vault/structure", none, 200, "vaultUpgrades.view", "long"],
  ["POST", "/api/vault/upgrade", { action: "start" }, 200, "vaultUpgrades.run", "long"],
  ["GET", "/api/vault/places", none, 200, "vaultPlaces.missing", "long"],
  ["POST", "/api/vault/places", none, 200, "vaultPlaces.create", "long"],
  ["GET", "/api/vault/repositories", none, 200, "setup.repositories", "long"],
  ["POST", "/api/vault/clone", { repository: "a" }, 200, "setup.cloneVault", "long"],
  [
    "POST",
    "/api/vault/create",
    { name: "", language: "", topics: [], repository: "" },
    200,
    "setup.createVault",
    "long",
  ],
  ["POST", "/api/vault/push", { repository: "a" }, 200, "setup.pushVault", "long"],
  ["GET", "/api/vault/conflicts", none, 200, "vault.conflicts", "long"],
  ["POST", "/api/vault/conflicts", { path: "a", choice: "mine" }, 200, "vault.resolve", "long"],
  ["GET", "/api/about-me", none, 200, "facts.read"],
  ["GET", "/api/template-parts", none, 200, "templateParts.list"],
  ["POST", "/api/template-parts", { path: "a", choice: "new" }, 200, "templateParts.list templateParts.choose"],
  // vault encryption
  ["GET", "/api/vault/secrets", none, 200, "encryption.status", "long"],
  ["POST", "/api/vault/secrets/password", { password: "a" }, 200, "encryption.setPassword encryption.status", "long"],
  ["POST", "/api/vault/secrets/unlock", { password: "a" }, 200, "encryption.unlock", "long"],
  ["POST", "/api/vault/secrets/lock", none, 200, "encryption.lock encryption.status", "long"],
  [
    "PUT",
    "/api/vault/secrets/patterns",
    { added: [], off: [] },
    200,
    "encryption.setPatterns encryption.status",
    "long",
  ],
  ["POST", "/api/vault/secrets/confirm", { patterns: [], files: [] }, 200, "encryption.confirmRemovals", "long"],
  [
    "POST",
    "/api/vault/secrets/change-password",
    { password: "a" },
    200,
    "encryption.changePassword encryption.status",
    "long",
  ],
  ["POST", "/api/vault/secrets/new-key", { password: "a" }, 200, "encryption.changePassword encryption.status", "long"],
  ["GET", "/api/vault/secrets/plain-history", none, 200, "files.plainHistoryOf", "long"],
  ["POST", "/api/vault/secrets/encrypt-file", { path: "a" }, 200, "files.encrypt", "long"],
  ["POST", "/api/vault/secrets/new-file", { folder: "", name: "a" }, 201, "files.createSecret", "long"],
  ["POST", "/api/vault/secrets/decrypt-file", { path: "a" }, 200, "files.decrypt", "long"],
  ["POST", "/api/vault/secrets/accept-key", none, 200, "encryption.acceptKey encryption.status", "long"],
  ["GET", "/api/files/encrypted", none, 200, "encryption.readFile"],
  ["PUT", "/api/files/encrypted", { path: "a", text: "", version: "v" }, 200, "encryption.saveFile"],
  // location
  ["GET", "/api/location", none, 200, "location.currentPlace hub.role location.nearHome"],
  ["POST", "/api/location", { latitude: 1, longitude: 1, takenAt: 1 }, 200, "location.save"],
  // pages
  ["POST", "/api/pages/frame", { path: "a", ...theme }, 200, "pages.frame"],
  ["POST", "/api/pages/loaded", { token: "t" }, 200, "pages.loaded"],
  ["POST", "/api/pages/release", { tokens: [] }, 204, "pages.release"],
  ["POST", "/api/pages/save", { path: "a" }, 200, "savedPages.save"],
  ["POST", "/api/pages/places", { path: "a" }, 200, "savedPages.places"],
  ["POST", "/api/pages/remove", { path: "a" }, 200, "savedPages.remove"],
  // widgets
  ["GET", "/api/widgets", none, 200, "widgets.list"],
  ["POST", "/api/widgets", { repository: "a" }, 201, "widgets.add"],
  ["POST", "/api/widgets/check", none, 200, "widgets.reviewAll"],
  ["POST", "/api/widgets/updates", none, 200, "widgets.checkUpdates widgets.list"],
  ["PUT", "/api/widgets/layout", {}, 200, "widgets.saveLayout"],
  ["POST", "/api/widgets/frames", theme, 200, "widgets.frames"],
  ["POST", "/api/widgets/frames/release", { tokens: [] }, 204, "widgets.release"],
  ["POST", "/api/widgets/places", { paths: [] }, 200, "widgets.defaultPlaces"],
  ["POST", "/api/widgets/folders", { path: "a" }, 201, "widgets.createFolder"],
  [
    "POST",
    "/api/widgets/preview",
    { project: "p", clone: "c", repository: "r", mode: "mine", ...theme },
    200,
    "widgets.preview",
  ],
  [
    "POST",
    "/api/widgets/preview/approve",
    { project: "p", clone: "c", repository: "r", digest: "d", values: {}, ...theme },
    200,
    "widgets.approvePreview",
  ],
  ["DELETE", "/api/widgets/o/n", none, 200, "widgets.remove"],
  ["GET", "/api/widgets/o/n/review", none, 200, "widgets.review"],
  ["POST", "/api/widgets/o/n/approve", { commit: "c", values: {} }, 200, "widgets.approve"],
  ["POST", "/api/widgets/o/n/refuse", none, 200, "widgets.refuseUpdate"],
  ["PUT", "/api/widgets/o/n/enabled", { enabled: true }, 200, "widgets.setEnabled"],
  // no route
  ["GET", "/api/other", none, 404, ""],
  ["GET", "/other/summary-chat", none, 404, "", "long"],
];

describe("each route behind the login", () => {
  test.each(
    rows.map((row) => [`${row[0]} ${row[1]}${row[2] === undefined ? "" : ` ${JSON.stringify(row[2])}`}`, row] as const),
  )("%s", async (_name, [method, path, body, status, expected, long]) => {
    const answer = await ask(method, path, body);
    expect({ status: answer.status, calls: calls.join(" "), long: longRequests }).toEqual({
      status,
      calls: expected,
      long: long === undefined ? 0 : 1,
    });
  });
});
