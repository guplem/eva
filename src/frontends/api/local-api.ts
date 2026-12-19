/**
 * The local API of one Eva instance: HTTP for commands, a WebSocket for events.
 * It listens on the loopback address only; remote access goes through
 * `tailscale serve`. Every request passes the guards below first.
 */
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Server, ServerWebSocket } from "bun";
import { z } from "zod";
import { effortLevels, modelAliases } from "../../shared/engine-port.ts";
import { notificationKinds } from "../../core/alerts/chat-notifications.ts";
import { checkNames } from "../../core/checks.ts";
import { menuTextLength } from "../../core/composer-menu/composer-menu.ts";
import { defaultChatNameRules } from "../../core/sessions/chat-namer.ts";
import { installableTools, type Eva } from "../../core/eva.ts";
import { thingsReportLimit } from "../../core/things/things-changed.ts";
import type { VaultDownload } from "../../core/files/file-download.ts";
import { textOf } from "../../core/files/file-browser.ts";
import { pageSecretNames } from "../../core/settings/live-settings.ts";
import { parseProjectQuery } from "../../core/projects/project-catalog.ts";
import {
  oldProjectStatuses,
  projectStatuses,
  projectStatusFilters,
  type ProjectStatus,
} from "../../shared/project-statuses.ts";
import { projectTypes } from "../../shared/project-types.ts";
import { repositoryCatalog, type RepositoryTypeName } from "../../core/projects/repository-catalog.ts";
import type {
  DeviceLoginApprover,
  DeviceLoginEvent,
  DeviceLoginRequest,
} from "../../core/remote-access/device-logins.ts";
import type { TailnetSnapshot } from "../../core/remote-access/remote-access.ts";
import { maxSpokenCharacters } from "../../core/voice/speaker.ts";
import { maxWriteBytes } from "../../core/widgets/widget-data.ts";
import { widgetSizes } from "../../core/widgets/widget-kinds.ts";
import { maxCardRows } from "../../core/widgets/widget-layout.ts";
import { widgetInputValueSchema } from "../../core/widgets/widget-list.ts";
import { widgetPolicy, widgetTheme } from "../../core/widgets/widget-policy.ts";
import { pagePolicy, vaultFilePolicy } from "../../core/pages/page-policy.ts";
import webPage from "../web/index.html";
import icon192 from "../web/icons/icon-192.png" with { type: "file" };
import icon512 from "../web/icons/icon-512.png" with { type: "file" };
import iconSvg from "../web/icons/icon.svg" with { type: "file" };
import shortcutCases from "../web/icons/shortcut-cases.png" with { type: "file" };
import shortcutChat from "../web/icons/shortcut-chat.png" with { type: "file" };
import shortcutFiles from "../web/icons/shortcut-files.png" with { type: "file" };
import shortcutProjects from "../web/icons/shortcut-projects.png" with { type: "file" };
import { serviceWorkerScript } from "../web/service-worker-script.ts";
import { shareAction } from "../web/share-target.ts";
import { compressedJson } from "./json-compression.ts";
import { bundledWebRoutes } from "./web-bundle-routes.ts";
import type { SessionEvent } from "../../shared/events.ts";
import { EvaError, isEvaError } from "../../shared/errors.ts";
import { currentLifeKindName, isLifeKind } from "../../shared/life-kinds.ts";
import type { Logger } from "../../shared/logger.ts";
import { unlockHeader } from "../../shared/vault-unlock.ts";
import { listedSessions, openedSession, recentTurnsWithSteps } from "./session-list.ts";

export interface LocalApiOptions {
  readonly eva: Eva;
  /** 0 picks a free port; the default instance uses 7420. */
  readonly port: number;
  readonly token: string;
  /** Host names other than the loopback ones, such as the instance's Tailscale name. */
  readonly extraHosts: readonly string[];
  /** When not empty, a request that `tailscale serve` marks with an identity must carry one of these. */
  readonly allowedTailscaleIdentities: readonly string[];
  /**
   * This machine's tailnet name and owner, read on each request: Tailscale can become ready
   * after the start. With no configured identities, only the owner gets in (plug and play).
   */
  readonly tailnet?: () => TailnetSnapshot | null;
  /** Seconds before Bun closes an idle request. Default: 255, the maximum. A test sets a short one. */
  readonly idleTimeoutSeconds?: number;
  /** Gets each unexpected error of a request. */
  readonly logger?: Logger;
}

export interface LocalApi {
  readonly url: string;
  stop(): void;
}

interface SocketData {
  unsubscribe: (() => void)[];
  /** A web page, which shows device requests. `eva chat` opens a socket too, but shows none. */
  isPage: boolean;
  /** The device token of a device login, or null for a login with the token. A removal closes the socket. */
  deviceToken: string | null;
}

/** A model or an effort. The old `default` of a page from before #550 means the settings' choice for new chats. */
const modelSchema = z
  .enum([...modelAliases, "default"])
  .transform((model) => (model === "default" ? undefined : model));
const effortSchema = z
  .enum([...effortLevels, "default"])
  .transform((effort) => (effort === "default" ? undefined : effort));
const engineSchema = z.enum(["claude-code", "pi"]);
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
/** About 20 minutes of the page's Opus recording: more than any voice note needs. */
const maxVoiceNoteBytes = 25 * 1024 * 1024;
/** The id that the page gives a voice note to follow its progress, or null. A strange id follows nothing. */
function voiceNoteId(url: URL): string | null {
  const id = url.searchParams.get("note");
  return id !== null && /^[\w-]{1,64}$/.test(id) ? id : null;
}
/** Above the 20 MB that Telegram lets Eva download, so the web chat takes at least what Telegram takes. */
const maxReceivedFileBytes = 25 * 1024 * 1024;
/** A part of read aloud: its text, and the voice that the card names or the language of the part. */
const speechSchema = z.object({
  text: z.string(),
  language: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
    .optional(),
  voice: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,100}$/)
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
const archiveSchema = z.object({ archived: z.boolean() });
const approvalSchema = z.object({ answer: z.enum(["allow", "deny"]) });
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
const problemKeySchema = z.object({ key: z.string().min(1) });
/** With `until`, a snooze until that time (#1315). Without it, a dismiss. */
const problemHideSchema = problemKeySchema.extend({ until: z.iso.datetime().optional() });
/** What `eva things` changed (#1426). Eva trusts no path: she syncs only the Things that she finds in the vault. */
const thingsReportSchema = z.object({ paths: z.array(z.string().min(1).max(2_000)).max(thingsReportLimit) });
/** The answer to the question about a calendar event that someone edited (#1414). */
const thingCalendarAnswerSchema = z.object({ thingId: z.string().min(1), answer: z.enum(["apply", "restore"]) });
/** The form of a Thing in the web app (#1412). The core reads each value, so a wrong one answers its reason. */
const thingFormSchema = z.strictObject({
  name: z.string().max(500).optional(),
  description: z.string().max(100_000).nullable().optional(),
  importance: z.union([z.string(), z.number()]).optional(),
  durationMin: z.string().max(100).optional(),
  durationMax: z.string().max(100).optional(),
  startDate: z.string().max(100).nullable().optional(),
  finishDate: z.string().max(100).nullable().optional(),
  repetitions: z.number().optional(),
  repetitionsUnit: z.string().max(50).optional(),
  wait: z.number().optional(),
  waitUnit: z.string().max(50).optional(),
  weeklySchedule: z.array(z.string().max(200)).max(100).optional(),
  needs: z.array(z.string().max(200)).max(100).optional(),
  dependencies: z
    .array(
      z.strictObject({
        thingId: z.string().min(1),
        completionCriteria: z.enum(["fullyFinished", "temporallyFinished"]),
      }),
    )
    .max(500)
    .optional(),
});
const thingTarget = { reference: z.string().min(1), version: z.string().optional() };
const thingChangeSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("create"),
    name: z.string().min(1).max(500),
    folder: z.string().min(1),
    form: thingFormSchema,
  }),
  z.strictObject({ action: z.enum(["edit", "reject"]), ...thingTarget, form: thingFormSchema }),
  z.strictObject({ action: z.enum(["complete", "delete", "restore"]), ...thingTarget }),
  z.strictObject({ action: z.literal("uncomplete"), ...thingTarget, at: z.string().min(1) }),
]);
const sessionSettingsSchema = z.strictObject({
  avoidedFolders: z.array(z.string().max(1_000)).max(500).optional(),
  avoidance: z.enum(["deprioritize", "avoid", "completelyAvoid"]).optional(),
  minimumImportance: z.number().min(0).max(1).optional(),
  shortFirst: z.boolean().optional(),
});
const unmetNeedsSchema = z.array(z.string().max(200)).max(100);
const untilSchema = z.string().max(20);
/** One change of the Things session from the home page (#1413). */
const thingSessionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("start"),
    until: untilSchema,
    unmetNeeds: unmetNeedsSchema,
    settings: sessionSettingsSchema.optional(),
  }),
  z.strictObject({
    action: z.literal("change"),
    until: untilSchema.optional(),
    unmetNeeds: unmetNeedsSchema.optional(),
    settings: sessionSettingsSchema.optional(),
  }),
  z.strictObject({ action: z.literal("next") }),
  z.strictObject({
    action: z.literal("thing"),
    change: z.discriminatedUnion("action", [
      z.strictObject({ action: z.literal("reject"), ...thingTarget, form: thingFormSchema }),
      z.strictObject({ action: z.enum(["complete", "delete"]), ...thingTarget }),
    ]),
  }),
  z.strictObject({ action: z.literal("end"), clearActive: z.boolean() }),
]);
const notificationsReadSchema = z.union([
  z.object({ seqs: z.array(z.number().int()).max(1000) }),
  z.object({ all: z.literal(true) }),
]);
/** An older open page can still filter by `idea`, which reads as paused now (#859). */
const statusSchema = z
  .enum([...projectStatusFilters, "idea"])
  .transform((status) => (status === "idea" ? "paused" : status))
  .optional();
const loginSchema = z.object({ token: z.string().min(1) });
const pushSchema = z.object({ note: z.string().max(10_000).optional() });
const updateSchema = z.object({
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .optional(),
});
/** `ifStale` reuses a recent check, as the Versions page does on each open. */
const updateCheckSchema = z.object({ ifStale: z.boolean().optional() });
const toolInstallSchema = z.object({ program: z.enum(installableTools) });
const projectWorkSchema = z.object({ request: z.string().min(1), reportToSessionId: z.string().min(1).optional() });
/** A project file is a note: 1 MB is far more than one needs. */
const projectFileSchema = z.object({ version: z.string().min(1), text: z.string().max(1_000_000) });
const vaultFileSchema = projectFileSchema.extend({ path: z.string() });
const favoriteSchema = z.object({ path: z.string(), favorite: z.boolean() });
/** The limit keeps one request from making the core stat without end. The page splits a longer list (`maxPathsPerAsk`). */
const existingFilesSchema = z.object({ paths: z.array(z.string()).max(500) });
const vaultRenameSchema = z.object({ path: z.string(), name: z.string().max(1_000) });
const vaultFilePathSchema = z.object({ path: z.string() });
const vaultNewEntrySchema = z.object({
  folder: z.string(),
  name: z.string().max(1_000),
  kind: z.enum(["file", "folder"]),
});
/** A status that a page sends. An older open page can send a status that #859 replaced. */
const sentStatusSchema = z.enum([...projectStatuses, "idea", "in-use"]);

/**
 * The status and the in-use flag of a sent status. An older page has no In use box, but it sends
 * back the flag that it read. So the old `in-use` status wins over that flag, and `idea` keeps it.
 */
function readSentStatus<Status extends string | null>(
  status: Status,
  inUse: boolean | undefined,
): { readonly status: ProjectStatus | Exclude<Status, string>; readonly inUse: boolean | undefined } {
  if (status === null) return { status: null as Exclude<Status, string>, inUse };
  const old = Object.hasOwn(oldProjectStatuses, status) ? oldProjectStatuses[status] : undefined;
  if (old === undefined) return { status: status as ProjectStatus, inUse };
  return { status: old.status, inUse: old.inUse ? true : inUse };
}

const projectDetailsSchema = z.object({
  version: z.string().min(1),
  title: z.string().max(500),
  status: sentStatusSchema.nullable(),
  /** An older page sends none, which keeps the key (#859). */
  inUse: z.boolean().optional(),
  tags: z.array(z.string().max(200)).max(100),
  repos: z.array(z.string().max(2_000)).max(100),
  /** An older page sends none, which keeps the type (#703). */
  type: z.enum(projectTypes).optional(),
  /** An older page sends none, which keeps the date (#826). */
  closed: z.string().max(20).nullable().optional(),
});
const repositoryTypeNames = repositoryCatalog.map((type) => type.name) as [RepositoryTypeName, ...RepositoryTypeName[]];
const repositoryTypeSchema = z.object({ repository: z.string().min(1).max(2_000), type: z.enum(repositoryTypeNames) });
const repositoryFixSchema = z.object({
  repository: z.string().min(1).max(2_000),
  items: z.array(z.string().max(500)).max(200).nullable(),
});
/**
 * The form sends `repository`. An older page sends `github: true`, which reads as a standard
 * private repository, as Eva made before repository types (#681).
 */
const newProjectSchema = z
  .object({
    name: z.string().min(1).max(500),
    description: z.string().max(10_000),
    status: sentStatusSchema,
    inUse: z.boolean().optional(),
    tags: z.array(z.string().max(200)).max(100),
    github: z.boolean().optional(),
    repository: z.object({ type: z.enum(repositoryTypeNames), visibility: z.enum(["private", "public"]) }).nullish(),
    drive: z.boolean(),
    /** An older page sends none: a software project, as before specialists (#703). */
    type: z.enum(projectTypes).default("software"),
  })
  .transform(({ github, repository, status, inUse, ...rest }) => ({
    ...rest,
    ...readSentStatus(status, inUse),
    repository: repository ?? (github === true ? { type: "standard" as const, visibility: "private" as const } : null),
  }));
const settingsPatchSchema = z.record(z.string(), z.unknown());
const secretSchema = z.object({ value: z.string() });
const trustAnswerSchema = z.object({ url: z.string().min(1).max(2_000) });
const deviceCodeSchema = z.object({ code: z.string().min(1).max(20) });
const loginLinkSchema = z.object({ secret: z.string().min(1).max(200) });
/** The account of a browser on Eva's own computer, which has no Tailscale account. */
const localAccount = "this computer";
/** The address that Google sent the browser to, or its code alone. */
const googleLoginSchema = z.object({ address: z.string().min(1).max(10_000) });
const vaultCloneSchema = z.object({ repository: z.string().min(1).max(2_000) });
const vaultPushSchema = vaultCloneSchema;
/** A vault password (#707). Its length rule lives in the core, so the reason reads the same everywhere. */
const passwordSchema = z.object({ password: z.string().max(1_000) });
const secretPatternsSchema = z.object({
  added: z.array(z.string().max(500)).max(200),
  off: z.array(z.string().max(500)).max(200),
});
const confirmSchema = z.object({
  patterns: z.array(z.string().max(500)).max(200),
  files: z.array(z.string().max(2_000)).max(10_000),
});
const encryptedSaveSchema = z.object({
  path: z.string().min(1).max(2_000),
  text: z.string().max(1_000_000),
  version: z.string().min(1).max(100),
});
const newVaultSchema = z.object({
  name: z.string().max(200),
  language: z.string().max(200),
  // A page from before this question sends none: the notes are in English then.
  notesLanguage: z.string().max(200).default(""),
  topics: z.array(z.string().max(200)).max(50),
  repository: z.string().max(2_000),
  // A page from before #707 sends none, and the core then says that the password is too short.
  password: z.string().max(1_000).default(""),
  // The browser's locale and zone (#770). A page from before sends none: the hub's own serve.
  locale: z.string().max(100).optional(),
  timeZone: z.string().max(100).optional(),
});
const claudeLoginSchema = z.object({ code: z.string().min(1).max(10_000) });
const piLoginStartSchema = z.object({ provider: z.string().min(1).max(100), method: z.enum(["oauth", "api_key"]) });
// An empty answer is valid: pi asks, for example, for an optional enterprise address.
const piLoginAnswerSchema = z.object({ text: z.string().max(10_000) });
const conflictPickSchema = z.object({ path: z.string().min(1), choice: z.enum(["mine", "theirs", "both"]) });
/** The schedule rules live in the core; the API only needs an object. */
const scheduleEntrySchema = z.record(z.string(), z.unknown());
/** The rules go to a model with each first turn, so they stay short. */
const chatNameRulesSchema = z.object({ rules: z.string().max(4_000) });
/** Eva sends the rules with every Assistant turn, so a huge text would make each turn slow and costly. */
const assistantRulesSchema = z.object({ version: z.string().min(1).max(100), text: z.string().max(50_000) });
const restoreRulesSchema = z.object({ version: z.string().min(1).max(100), backup: z.boolean() });
/** A menu item name: the core checks that it is a file name. */
const menuNameSchema = z.string().max(200);
const textActionSchema = z.object({
  name: menuNameSchema,
  previousName: menuNameSchema.optional(),
  model: z.enum(modelAliases),
  prompt: z.string().max(menuTextLength),
});
const savedPromptSchema = z.object({
  name: menuNameSchema,
  previousName: menuNameSchema.optional(),
  text: z.string().max(menuTextLength),
});
const menuItemNameSchema = z.object({ name: menuNameSchema });
/** The typed text of a message box, which can hold a long paste. */
const textActionRunSchema = z.object({ name: menuNameSchema, engine: engineSchema, text: z.string().max(200_000) });
/** A step of a vault upgrade (#773). */
const vaultUpgradeSchema = z.object({ action: z.enum(["start", "finish", "drop", "undo"]) });
/** A template part is a path from the vault root, such as `.eva/settings/text-actions/Polish.md`. */
const templateChoiceSchema = z.object({ path: z.string().min(1).max(500), choice: z.enum(["new", "mine"]) });
/**
 * A point from the web app's location, with the radius of its error in meters. A web app that
 * loaded before #689 sends `lat` and `lon`, so Eva reads them too. Remove them after one release.
 */
const locationSchema = z.preprocess(
  (body) =>
    typeof body === "object" && body !== null && !("latitude" in body) && "lat" in body
      ? { latitude: body.lat, ...("lon" in body ? { longitude: body.lon } : {}), ...body }
      : body,
  z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().min(0).nullable().default(null),
    /** When the device took the point, in milliseconds since 1970, as the browser gives it. */
    takenAt: z.number().int().positive(),
  }),
);
/** A browser's push subscription, as its push manager gives it. */
const pushDeviceSchema = z.object({
  subscription: z.object({
    endpoint: z.string().min(1).max(2_000),
    keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
  }),
  label: z.string().min(1).max(200),
});
const pushEndpointSchema = z.object({ endpoint: z.string().min(1).max(2_000) });
const pushKindsSchema = pushEndpointSchema.extend({ kinds: z.array(z.enum(notificationKinds)).max(10) });
/**
 * `chats`: the sessions that the page shows. A page from before #614 sends none, and reads as null.
 * A page of a device with no notifications sends no `endpoint` (#1136). `active`: the person used
 * the page a short time ago. A page from before #1136 sends none, and reads as away.
 */
const pushInViewSchema = z.object({
  endpoint: z
    .string()
    .min(1)
    .max(2_000)
    .nullish()
    .transform((endpoint) => endpoint ?? null),
  pageId: z.string().min(1).max(100),
  inView: z.boolean(),
  active: z.boolean().optional(),
  chats: z
    .array(z.string().min(1).max(100))
    .max(20)
    .optional()
    .transform((chats) => chats ?? null),
});
/** A PATCH turns a schedule off or on, or edits the fields that the schedule form shows. */
const scheduleChangeSchema = z.union([
  z.strictObject({ enabled: z.boolean() }),
  z.strictObject({ fields: scheduleEntrySchema }),
]);
const logsQuerySchema = z.object({
  level: z.enum(["warn", "error"]).default("warn"),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const widgetAddSchema = z.object({ repository: z.string().min(1).max(2_000) });
/** The page's colour scheme and the contract colours, as its browser computes them. The core keeps only plain colours. */
const widgetFramesSchema = z.object({
  scheme: z.enum(["light", "dark"]),
  colors: z.record(z.string().max(40), z.string().max(200)).default({}),
  keep: z.array(z.string().max(100)).max(100).default([]),
});
const widgetReleaseSchema = z.object({ tokens: z.array(z.string().max(100)).max(100) });
/** The frame of one page in a chat answer (#1129): its path from the vault root, and the theme as for a widget. */
const pageFrameSchema = z.object({
  path: z.string().min(1).max(1_000),
  scheme: z.enum(["light", "dark"]),
  colors: z.record(z.string().max(40), z.string().max(200)).default({}),
  /** True for a file that the Files page shows (#1381): the file at the path, and no other page of its name. */
  exact: z.boolean().default(false),
});
/** The token of a page frame that loaded. */
const pageLoadedSchema = z.object({ token: z.string().max(100) });
/** A page to save or remove, by the path of its marker. */
const pagePathSchema = z.object({ path: z.string().min(1).max(1_000) });
/** The page to save, and the folder that the person chose for it (#1379). With no folder, Eva picks the place. */
const pageSaveSchema = z.object({ path: z.string().min(1).max(1_000), folder: z.string().max(1_000).optional() });
/** The page that the chooser of Save opens for, and the chat that shows it (#1379). */
const pagePlacesSchema = z.object({ path: z.string().min(1).max(1_000), session: z.string().max(200).optional() });
/** The page to pin beside a chat, or null to unpin (#1130). */
const pinSchema = z.object({ path: z.string().min(1).max(1_000).nullable() });
/** The default places of a form (#984), by their path from the vault root. */
const widgetPlacesSchema = z.object({ paths: z.array(z.string().max(1_000)).max(100) });
const widgetFolderSchema = z.object({ path: z.string().min(1).max(1_000) });
const widgetApproveSchema = z.object({
  commit: z.string().min(1).max(100),
  values: z.record(z.string().max(100), widgetInputValueSchema),
  /** True after a format conflict: each input with a conflict gets read access only (#692). */
  readOnly: z.boolean().optional(),
});
/** The preview of a widget from a clone of its project (#693). */
const widgetPreviewSchema = z.object({
  project: z.string().min(1).max(200),
  clone: z.string().min(1).max(100),
  repository: z.string().min(1).max(200),
  mode: z.enum(["example", "mine"]),
  scheme: z.enum(["light", "dark"]),
  colors: z.record(z.string().max(40), z.string().max(200)).default({}),
});
const widgetPreviewApproveSchema = widgetPreviewSchema.omit({ mode: true }).extend({
  digest: z.string().min(1).max(100),
  values: z.record(z.string().max(100), widgetInputValueSchema),
});
const widgetEnabledSchema = z.object({ enabled: z.boolean() });
/**
 * One slot of the layout editor: a place inside the grid, and a shape in columns and rows. A page
 * that an older Eva served can still send a `size` (#985).
 */
const layoutSlotSchema = z
  .object({
    column: z.number().int().min(1).max(4),
    row: z.number().int().min(1).max(60),
    columns: z.number().int().min(1).max(4).optional(),
    rows: z.number().int().min(1).max(maxCardRows).optional(),
    size: z.enum(widgetSizes).optional(),
  })
  .refine((slot) => slot.column + (slot.columns ?? 1) - 1 <= 4, "The card does not fit in four columns.");
const layoutSlotsSchema = z.record(z.string().max(200), layoutSlotSchema).nullable().optional();
/** The widget of the header slot beside the greeting (#1007), or none; null puts the default back. */
const headerChoiceSchema = z
  .object({ id: z.string().max(200).nullable() })
  .nullable()
  .optional();
const widgetLayoutSchema = z.object({
  computer: layoutSlotsSchema,
  phone: layoutSlotsSchema,
  header: headerChoiceSchema,
});
/** The core refuses a larger write too; this check stops it before Eva reads the body. */
const maxWidgetWriteBytes = maxWriteBytes;
/** The login cookies live a year; the person logs out to end them. */
const cookieMaxAgeSeconds = 365 * 24 * 60 * 60;
const tokenCookie = "eva_token";
const deviceCookie = "eva_device";
/** The part of the browser's user agent that the device label keeps. */
const deviceLabelBrowserLength = 120;

export function startLocalApi(options: LocalApiOptions): LocalApi {
  const sockets = new Set<ServerWebSocket<SocketData>>();
  const pages = new Set<ServerWebSocket<SocketData>>();
  const toPages = (event: DeviceLoginEvent): void => {
    for (const page of pages) page.send(JSON.stringify(event));
  };
  // A logged-in page is an approver too. A sleeping phone may keep a dead socket open, but
  // Telegram and the terminal still get each request.
  const pageApprover: DeviceLoginApprover = {
    name: "Eva page",
    canApprove: () => pages.size > 0,
    ask: (request) => toPages({ kind: "device_login_request", request: redactedRequest(request, options.eva) }),
    settled: (id, answer) => toPages({ kind: "device_login_settled", id, answer }),
  };
  const detachPageApprover = options.eva.deviceLogins.attachApprover(pageApprover);
  // The login is checked once, at the upgrade. So a removed device, such as a lost phone, would
  // keep its stream of events and stay an approver until its socket dropped.
  const stopForgetWatch = options.eva.deviceLogins.onForget(() => {
    for (const socket of sockets) {
      const deviceToken = socket.data.deviceToken;
      if (deviceToken !== null && !options.eva.deviceLogins.isValidToken(deviceToken)) socket.close();
    }
  });
  const webRoutes = bundledWebRoutes(webPage);
  const server: Server<SocketData> = Bun.serve<SocketData>({
    hostname: "127.0.0.1",
    port: options.port,
    // The page, its bundled files and the icons hold no data, so they load before the login. The
    // bundle gives the manifest a hashed path but leaves its icon paths as written, so those get fixed routes.
    // The built executable serves the page's files from its own routes, compressed and cached (#1042).
    routes: {
      ...(webRoutes ?? { "/": webPage }),
      "/icon.svg": staticFile(iconSvg, "image/svg+xml"),
      "/icon-192.png": staticFile(icon192, "image/png"),
      "/icon-512.png": staticFile(icon512, "image/png"),
      // The shortcuts of the installed app, on a long press of its icon (#1304).
      "/shortcut-chat.png": staticFile(shortcutChat, "image/png"),
      "/shortcut-files.png": staticFile(shortcutFiles, "image/png"),
      "/shortcut-projects.png": staticFile(shortcutProjects, "image/png"),
      "/shortcut-cases.png": staticFile(shortcutCases, "image/png"),
      // The worker must load from the root, so its scope is the whole app. It holds no data.
      "/sw.js": new Response(serviceWorkerScript, {
        headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" },
      }),
      // The service worker takes a share from the Android share menu (#1300). With no worker, as on the first load,
      // the share opens Eva, and the shared items are lost. This route reads no data.
      [shareAction]: { POST: () => new Response(null, { status: 303, headers: { location: "/" } }) },
    },
    development: false,
    // Bun closes a request after 10 idle seconds by default. Most routes run git or gh for a short
    // time, such as a setup report, so allow Bun's maximum. Longer routes turn the limit off below.
    idleTimeout: options.idleTimeoutSeconds ?? 255,
    fetch: async (request, bunServer) => {
      const url = new URL(request.url);
      // Before the login check: a widget has no cookie, and its token is its access (#691).
      if (url.pathname.startsWith("/widgets/")) return widgetRoute(request, url, options);
      const siteRefusal = guardSite(request, options);
      if (siteRefusal !== null) return siteRefusal;
      if (url.pathname === "/api/login" || url.pathname === "/api/logout") return session(request, url, options);
      if (url.pathname === "/api/login/device" || url.pathname.startsWith("/api/login/device/"))
        return deviceLogin(request, url, options);
      if (url.pathname === "/api/login/link") return loginLink(request, options);
      // A Tailscale identity alone never authenticates: any program on this machine can forge the header.
      if (!hasValidToken(request, options.token) && !hasValidDeviceCookie(request, options.eva)) {
        // A strict cookie stays out of a link that another app opens, and an installed iPhone app keeps
        // its own cookies. So a vault address opens the file on the Files page, behind the login (#1371).
        if (request.method === "GET" && url.pathname.startsWith("/vault/"))
          return new Response(null, {
            status: 303,
            headers: { location: `/#/files/${url.pathname.slice("/vault/".length)}` },
          });
        return json({ error: "A valid token is required." }, 401);
      }
      // The owner's rule: only a person with a shell as Eva's user, who can read the token, allows a device.
      if (url.pathname === "/api/devices/allow" && !hasValidToken(request, options.token))
        return json({ error: "Only the token, from a terminal on Eva's computer, can allow a device." }, 403);
      // The same rule for a login link: it lets in a new browser too.
      if (url.pathname === "/api/devices/link" && !hasValidToken(request, options.token))
        return json({ error: "Only the token, from a terminal on Eva's computer, can make a login link." }, 403);
      if (url.pathname === "/api/events") {
        return bunServer.upgrade(request, {
          data: {
            unsubscribe: [],
            isPage: url.searchParams.has("devices"),
            deviceToken: hasValidToken(request, options.token) ? null : cookieValue(request, deviceCookie),
          },
        })
          ? undefined
          : json({ error: "A WebSocket upgrade was expected." }, 400);
      }
      // Bun closes a request after the idle time above. An engine check waits for a whole real turn,
      // a vault sync or pick waits for git's network steps, the Google login waits for Google, the
      // GitHub login waits until the person confirms the code, and an update waits for the download
      // of the new version, as a tool install waits for its download. Each ends at its own timeout.
      if (
        url.pathname === "/api/update" ||
        url.pathname === "/api/tools/install" ||
        url.pathname === "/api/voice-notes/install" ||
        // A part of read aloud waits for the parts before it in the queue, and the Piper install for its download.
        url.pathname === "/api/speech" ||
        url.pathname === "/api/speech/install" ||
        url.pathname.startsWith("/api/checks/") ||
        url.pathname.startsWith("/api/vault/") ||
        url.pathname.startsWith("/api/google/") ||
        url.pathname.startsWith("/api/github/") ||
        // A summary waits for a model, and a Project chat may wait for a new clone.
        url.pathname.endsWith("/summary-chat") ||
        url.pathname.endsWith("/auto-rename") ||
        url.pathname.endsWith("/explain-step") ||
        (url.pathname.startsWith("/api/approvals/") && url.pathname.endsWith("/explain")) ||
        // A new repository's setup and the direct fixes run many GitHub calls, and the setup a clone (#681).
        (url.pathname === "/api/projects" && request.method === "POST") ||
        url.pathname.endsWith("/setup/fix") ||
        // A fork or a retry of a Project chat may wait for a new clone and a summary (issue 523).
        (url.pathname.startsWith("/api/sessions/") && /\/(fork|retry)$/.test(url.pathname)) ||
        // A new Project chat and a project's work may wait for a new clone, and a clone may take
        // 10 minutes. Every other POST to a project's clones runs git's network steps (#1076).
        (request.method === "POST" &&
          (url.pathname === "/api/sessions" || /^\/api\/projects\/[^/]+\/(work|clones(\/.*)?)$/.test(url.pathname)))
      )
        bunServer.timeout(request, 0);
      try {
        // As for the socket: a login with the token has no device login, whatever cookie it also carries.
        const deviceToken = hasValidToken(request, options.token) ? null : cookieValue(request, deviceCookie);
        return await compressedJson(
          request,
          (await devices(request, url, options.eva, pageApprover)) ??
            (await widgetsApi(request, url, options)) ??
            (await pagesApi(request, url, options.eva)) ??
            (await route(request, url, options.eva, deviceToken)),
        );
      } catch (error) {
        return errorResponse(error, request, options);
      }
    },
    websocket: {
      open(socket: ServerWebSocket<SocketData>) {
        sockets.add(socket);
        if (socket.data.isPage) {
          pages.add(socket);
          // Each page reads its Things again after a change, from any front end or from `eva things` (#1426).
          socket.data.unsubscribe.push(options.eva.onThingsChanged((event) => socket.send(JSON.stringify(event))));
        }
        socket.data.unsubscribe.push(
          options.eva.sessions.subscribe((event: SessionEvent) => {
            socket.send(JSON.stringify(event));
          }),
        );
        // Each page shows the unsent text that another page typed (issue 652).
        socket.data.unsubscribe.push(options.eva.unsentTexts.subscribe((event) => socket.send(JSON.stringify(event))));
      },
      message() {
        // Commands go over HTTP; the socket only carries events to the client.
      },
      close(socket: ServerWebSocket<SocketData>) {
        sockets.delete(socket);
        pages.delete(socket);
        for (const unsubscribe of socket.data.unsubscribe) unsubscribe();
      },
    },
  });

  return {
    url: `http://127.0.0.1:${String(server.port)}`,
    stop: () => {
      detachPageApprover();
      stopForgetWatch();
      void server.stop(true);
    },
  };
}

/**
 * Host, Origin and Tailscale identity checks. Returns a refusal, or null to go on.
 * `widgetRoute`: a sandboxed widget has no origin, so its requests carry `Origin: null`. Only the
 * widget routes take it; every other route, the device login too, keeps the refusal.
 */
function guardSite(request: Request, options: LocalApiOptions, widgetRoute = false): Response | null {
  const host = hostNameOf(request.headers.get("host"));
  if (host === null || !allowedHostNames(options).has(host)) return json({ error: "Unknown host." }, 403);

  // The whole origin must match, port included: a page on another local port shares the
  // host name and the SameSite cookie, but it is another site.
  const origin = request.headers.get("origin");
  const ownOrigin = origin !== null && safeHost(origin)?.toLowerCase() === request.headers.get("host")?.toLowerCase();
  if (origin !== null && !ownOrigin && !(widgetRoute && origin === "null")) {
    return json({ error: "Requests from other sites are refused." }, 403);
  }

  const identity = request.headers.get("tailscale-user-login");
  const allowed = allowedIdentities(options);
  // `tailscale serve` adds the identity header. A remote request without one is a tagged device or no Tailscale at all.
  const remote = !isLocalRequest(request);
  if (allowed.length > 0 && (identity === null ? remote : !allowed.includes(identity))) {
    // The page loads before this check, so its first read must say why, or it waits for ever (#322).
    const account = identity ?? "with no account name";
    return json(
      {
        error: `This Eva does not let in the Tailscale account ${account}. On Eva's computer, run \`eva setup\` for this Eva, and choose this account at the Tailscale account question. Or run \`eva settings set remoteAccess.allowedTailscaleIdentities '["${account}"]'\` for this Eva, and restart her. Then reload this page.`,
        code: "tailscale_account_refused",
      },
      403,
    );
  }
  return null;
}

/** Login and logout for the web UI: a strict, HTTP-only cookie, never a token in a URL. */
async function session(request: Request, url: URL, options: LocalApiOptions): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Not found." }, 404);
  if (url.pathname === "/api/logout") {
    const deviceToken = cookieValue(request, deviceCookie);
    if (deviceToken !== null) options.eva.deviceLogins.forget(deviceToken);
    const headers = new Headers();
    headers.append("set-cookie", cookieHeader(request, tokenCookie, "", 0));
    headers.append("set-cookie", cookieHeader(request, deviceCookie, "", 0));
    return new Response(null, { status: 204, headers });
  }
  let candidate: string;
  try {
    candidate = loginSchema.parse(await request.json()).token;
  } catch {
    return json({ error: "The request body is invalid." }, 400);
  }
  if (!sameText(candidate, options.token)) return json({ error: "This token is not valid." }, 401);
  return new Response(null, {
    status: 204,
    headers: { "set-cookie": cookieHeader(request, tokenCookie, options.token, cookieMaxAgeSeconds) },
  });
}

/**
 * Device login: a browser of an allowed Tailscale account, or on this computer, asks. The owner
 * allows it in Telegram or in the terminal, and the page polls until it gets the device cookie.
 * A browser asks only for itself: a request of another account looks expired.
 */
function deviceLogin(request: Request, url: URL, options: LocalApiOptions): Response {
  const account = deviceLoginAccount(request, options);
  if (account === null)
    return json({ error: "A device login works through Tailscale from an allowed account, or on this computer." }, 403);
  const deviceLogins = options.eva.deviceLogins;
  try {
    const id = decodeURIComponent(url.pathname.slice("/api/login/device/".length));
    if (request.method === "POST" && url.pathname === "/api/login/device") {
      const browser = (request.headers.get("user-agent") ?? "an unknown browser").slice(0, deviceLabelBrowserLength);
      return json(
        deviceLogins.request(account, `${account}, ${browser}`, { thisComputer: account === localAccount }),
        201,
      );
    }
    if (request.method === "GET" && id.length > 0) {
      const found = deviceLogins.check(id, account);
      if (found.state !== "allowed") return json({ state: found.state });
      return Response.json(
        { state: "allowed" },
        { headers: { "set-cookie": cookieHeader(request, deviceCookie, found.token, cookieMaxAgeSeconds) } },
      );
    }
  } catch (error) {
    return errorResponse(error, request, options);
  }
  return json({ error: "Not found." }, 404);
}

/**
 * A login link of `eva open`: a browser on this computer trades the link's secret for a device
 * cookie, once. A request through Tailscale never can: the link is for Eva's own computer (#407).
 */
async function loginLink(request: Request, options: LocalApiOptions): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Not found." }, 404);
  if (!isLocalRequest(request)) return json({ error: "A login link works only on Eva's computer." }, 403);
  let secret: string;
  try {
    secret = loginLinkSchema.parse(await request.json()).secret;
  } catch {
    return json({ error: "The request body is invalid." }, 400);
  }
  const browser = (request.headers.get("user-agent") ?? "an unknown browser").slice(0, deviceLabelBrowserLength);
  const deviceToken = options.eva.deviceLogins.redeemLoginLink(secret, `${localAccount}, ${browser}`);
  if (deviceToken === null)
    return json({ error: "This login link was used, or it expired. Run `eva open` again on this computer." }, 401);
  return new Response(null, {
    status: 204,
    headers: { "set-cookie": cookieHeader(request, deviceCookie, deviceToken, cookieMaxAgeSeconds) },
  });
}

/**
 * The devices and the device requests, for Settings and for the page as an approver. A device login
 * may use them too: the person removes a lost phone, or allows a new one, from any allowed device.
 * Returns null for any other path.
 */
async function devices(
  request: Request,
  url: URL,
  eva: Eva,
  pageApprover: DeviceLoginApprover,
): Promise<Response | null> {
  const logins = eva.deviceLogins;
  const parts = url.pathname.split("/").filter((part) => part.length > 0);
  if (parts[0] !== "api" || parts[1] !== "devices") return null;
  const method = request.method;
  if (parts.length === 3 && parts[2] === "link" && method === "POST") return json(logins.createLoginLink(), 201);
  if (parts.length === 2 && method === "GET")
    return json(
      logins.list(cookieValue(request, deviceCookie)).map((device) => ({ ...device, label: eva.redact(device.label) })),
    );
  if (parts[2] === "requests") {
    if (parts.length === 3 && method === "GET")
      return json(logins.waitingFor(pageApprover).map((waiting) => redactedRequest(waiting, eva)));
    if (parts.length === 4 && method === "POST" && parts[3] !== undefined) {
      const { answer } = approvalSchema.parse(await request.json());
      if (!logins.answerAs(pageApprover, decodeURIComponent(parts[3]), answer))
        return json({ error: "This request no longer waits. It expired, or someone answered it." }, 404);
      return new Response(null, { status: 204 });
    }
    return null;
  }
  if (parts.length === 3 && method === "DELETE" && parts[2] !== undefined) {
    if (!logins.forgetById(decodeURIComponent(parts[2]))) return json({ error: "No device has this id." }, 404);
    return new Response(null, { status: 204 });
  }
  return null;
}

/** A token of `Widgets.frames`: 32 random bytes in base64url. */
const widgetTokenPattern = /^[A-Za-z0-9_-]{43}$/;

/**
 * The files of a widget (#691), at `/widgets/<token>/<path>`. The token is the access: a sandboxed
 * frame has no cookie. Each answer carries the policy of the approved record and no referrer, and
 * never a redirect, which would drop the path of the policy.
 */
async function widgetRoute(request: Request, url: URL, options: LocalApiOptions): Promise<Response> {
  const refusal = guardSite(request, options, true);
  if (refusal !== null) return refusal;
  const widgets = options.eva.widgets;
  const [token = "", ...encoded] = url.pathname.slice("/widgets/".length).split("/");
  const host = request.headers.get("host") ?? "";
  const origin = `${request.headers.get("x-forwarded-proto") === "https" ? "https" : "http"}://${host}`;
  // A page of a chat answer (#1129) has a token of its own kind and a policy with no network.
  const pages = options.eva.pages;
  const isPage = pages !== null && widgetTokenPattern.test(token) && pages.has(token);
  const answer = (status: number, body: BodyInit | null = null, contentType?: string): Response => {
    const base = `${origin}/widgets/${token}/`;
    const headers = new Headers({
      "content-security-policy": isPage
        ? pagePolicy(base, origin)
        : widgetPolicy(base, origin, widgets?.hostsOf(token) ?? []),
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
      vary: "Origin",
    });
    // The frame's origin is `null`: a widget's own scripts and reads are requests from another
    // origin. A page loads its document and its style sheet with no such request.
    if (!isPage) headers.set("access-control-allow-origin", "null");
    if (contentType !== undefined) headers.set("content-type", contentType);
    return new Response(request.method === "HEAD" ? null : body, { status, headers });
  };
  if (!isPage && (widgets === null || !widgetTokenPattern.test(token))) return answer(404);
  // A widget or a page opened as a page of its own would show the person's data outside Eva.
  if (request.headers.get("sec-fetch-dest") === "document") return answer(403);
  if (isPage) {
    try {
      const path = encoded.map((part) => decodeURIComponent(part)).join("/");
      const served = pages.serve(token, path, request.method);
      if (served === null) return answer(404);
      const content = served.body === undefined ? null : (served.body as string | Uint8Array<ArrayBuffer>);
      return answer(served.status, content, served.contentType);
    } catch (error) {
      if (error instanceof URIError) return answer(400);
      options.logger?.log("error", "A page request failed.", {
        reason: options.eva.redact(error instanceof Error ? error.message : String(error)),
      });
      return answer(500);
    }
  }
  if (widgets === null) return answer(404);
  if (request.method === "OPTIONS") {
    if (!widgets.isLive(token)) return answer(404);
    const preflight = answer(204);
    // POST creates a calendar event (#974). The core decides which token may write.
    preflight.headers.set("access-control-allow-methods", "GET, POST, PUT, DELETE");
    preflight.headers.set("access-control-allow-headers", "content-type");
    preflight.headers.set("access-control-max-age", "600");
    return preflight;
  }
  try {
    const path = encoded.map((part) => decodeURIComponent(part)).join("/");
    // A dead token reads no body, and a body stops at the limit, also one with no length or a chunked one.
    const sendsBody = request.method === "PUT" || request.method === "POST";
    if (sendsBody && !widgets.isLive(token)) return answer(404);
    let body: Uint8Array | null = null;
    if (sendsBody) {
      body = await cappedBody(request, maxWidgetWriteBytes);
      if (body === null) return answer(413);
    }
    const served = await widgets.serve(token, path, request.method, body, url.searchParams);
    if (served === null) return answer(404);
    // A file read gives a Buffer, which a Response takes as it is.
    const content = served.body === undefined ? null : (served.body as string | Uint8Array<ArrayBuffer>);
    return answer(served.status, content, served.contentType);
  } catch (error) {
    if (error instanceof URIError) return answer(400);
    options.logger?.log("error", "A widget request failed.", {
      reason: options.eva.redact(error instanceof Error ? error.message : String(error)),
    });
    return answer(500);
  }
}

/** The body of a request, or null when it is longer than `limit`. It reads no more than `limit` and one chunk. */
async function cappedBody(request: Request, limit: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declared) || declared > limit) return null;
  if (request.body === null) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
/**
 * The tokens of the page frames in chat answers (#1129). A logged-in page already reads each vault
 * file on the Files page, so a token gives it no new access. Returns null for any other path.
 */
async function pagesApi(request: Request, url: URL, eva: Eva): Promise<Response | null> {
  if (request.method !== "POST" || !url.pathname.startsWith("/api/pages/")) return null;
  const pages = eva.pages;
  if (pages === null) return json({ error: "No vault is configured." }, 409);
  if (url.pathname === "/api/pages/frame") {
    const { path, scheme, colors, exact } = pageFrameSchema.parse(await request.json());
    return json(pages.frame(path, widgetTheme(scheme, colors), exact));
  }
  if (url.pathname === "/api/pages/loaded")
    return json({ served: pages.loaded(pageLoadedSchema.parse(await request.json()).token) });
  if (url.pathname === "/api/pages/release") {
    pages.release(widgetReleaseSchema.parse(await request.json()).tokens);
    return new Response(null, { status: 204 });
  }
  // Save writes in `.eva/` (#1130), or in a folder that the Files page can write in (#1379). Remove deletes only in
  // `.eva/`. Neither gives the page itself new access.
  if (url.pathname === "/api/pages/save") {
    const { path, folder } = pageSaveSchema.parse(await request.json());
    return json(eva.savePage(path, folder));
  }
  if (url.pathname === "/api/pages/places") {
    const { path, session } = pagePlacesSchema.parse(await request.json());
    return json(eva.pagePlaces(path, session));
  }
  if (url.pathname === "/api/pages/remove")
    return json(eva.removePage(pagePathSchema.parse(await request.json()).path));
  return null;
}

/**
 * The widget list of the settings and the cards of the grid (#691). An id is `<owner>/<name>`.
 * Returns null for any other path.
 */
async function widgetsApi(request: Request, url: URL, options: LocalApiOptions): Promise<Response | null> {
  const parts = url.pathname.split("/").filter((part) => part.length > 0);
  if (parts[0] !== "api" || parts[1] !== "widgets") return null;
  const widgets = options.eva.widgets;
  if (widgets === null) return json({ error: "No vault is configured." }, 409);
  const method = request.method;
  const ownHosts = [...allowedHostNames(options)];
  if (parts.length === 2 && method === "GET") return json(widgets.list());
  if (parts.length === 2 && method === "POST")
    return json(widgets.add(widgetAddSchema.parse(await request.json()).repository), 201);
  if (parts.length === 3 && parts[2] === "check" && method === "POST") return json(await widgets.reviewAll(ownHosts));
  // "Check for updates": every widget at once, whatever its interval (#693).
  if (parts.length === 3 && parts[2] === "updates" && method === "POST") {
    await widgets.checkUpdates(true, ownHosts);
    return json(widgets.list());
  }
  if (parts.length === 3 && parts[2] === "layout" && method === "PUT")
    return json(widgets.saveLayout(widgetLayoutSchema.parse(await request.json())));
  if (parts.length === 3 && parts[2] === "frames" && method === "POST") {
    const { scheme, colors, keep } = widgetFramesSchema.parse(await request.json());
    return json(widgets.frames(widgetTheme(scheme, colors), keep));
  }
  if (parts.length === 3 && parts[2] === "preview" && method === "POST") {
    const { mode, scheme, colors, ...place } = widgetPreviewSchema.parse(await request.json());
    return json(await widgets.preview(place, mode, widgetTheme(scheme, colors), ownHosts));
  }
  if (parts.length === 3 && parts[2] === "places" && method === "POST")
    return json(widgets.defaultPlaces(widgetPlacesSchema.parse(await request.json()).paths));
  if (parts.length === 3 && parts[2] === "folders" && method === "POST") {
    const { path } = widgetFolderSchema.parse(await request.json());
    await widgets.createFolder(path);
    return json({ path }, 201);
  }
  // A POST of four parts is no widget route of its own: the widget id routes take DELETE only.
  if (parts.length === 4 && parts[2] === "preview" && parts[3] === "approve" && method === "POST") {
    const { digest, values, scheme, colors, ...place } = widgetPreviewApproveSchema.parse(await request.json());
    return json(await widgets.approvePreview(place, digest, values, widgetTheme(scheme, colors), ownHosts));
  }
  if (parts.length === 4 && parts[2] === "frames" && parts[3] === "release" && method === "POST") {
    widgets.release(widgetReleaseSchema.parse(await request.json()).tokens);
    return new Response(null, { status: 204 });
  }
  if (parts.length < 4 || parts.length > 5) return json({ error: "Not found." }, 404);
  const id = `${decodeURIComponent(parts[2] ?? "")}/${decodeURIComponent(parts[3] ?? "")}`.toLowerCase();
  const action = parts[4];
  if (action === undefined && method === "DELETE") return json(widgets.remove(id));
  if (action === "review" && method === "GET") return json(await widgets.review(id, ownHosts));
  if (action === "approve" && method === "POST") {
    const { commit, values, readOnly } = widgetApproveSchema.parse(await request.json());
    return json(await widgets.approve(id, commit, values, ownHosts, readOnly === true));
  }
  if (action === "refuse" && method === "POST") return json(widgets.refuseUpdate(id));
  if (action === "enabled" && method === "PUT")
    return json(widgets.setEnabled(id, widgetEnabledSchema.parse(await request.json()).enabled));
  return json({ error: "Not found." }, 404);
}

// A device login has the same control as the token: the owner chose this in #137.
/** `deviceToken` is the caller's device login, or null for a login with the token. */
async function route(request: Request, url: URL, eva: Eva, deviceToken: string | null): Promise<Response> {
  const parts = url.pathname.split("/").filter((part) => part.length > 0);
  const method = request.method;

  if (method === "GET" && url.pathname === "/api/status") return json(eva.status());
  if (method === "GET" && url.pathname === "/api/versions") return json(await eva.versions());
  if (method === "GET" && url.pathname === "/api/versions/latest") return json(await eva.latestToolVersions());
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
  if (method === "GET" && url.pathname === "/api/projects") {
    const status = statusSchema.parse(url.searchParams.get("status") ?? undefined);
    const tag = url.searchParams.get("tag");
    // Read the filter words here: the CLI sends its words as they are.
    const query = parseProjectQuery(url.searchParams.get("text") ?? "");
    return json(
      eva.projects({
        ...query,
        ...(status === undefined ? {} : { status }),
        ...(tag === null ? {} : { tag }),
      }),
    );
  }
  if (method === "POST" && url.pathname === "/api/projects")
    return json(await eva.createProject(newProjectSchema.parse(await request.json())), 201);
  if (method === "POST" && url.pathname === "/api/sessions") {
    const input = newSessionSchema.parse(await request.json());
    const engine = input.engine === undefined ? {} : { engine: input.engine };
    if (input.mode === "assistant") {
      const effort = input.effort === undefined ? {} : { effort: input.effort };
      const model = input.model === undefined ? {} : { model: input.model };
      return json(eva.createAssistantSession({ source: "web", ...model, ...effort, ...engine }), 201);
    }
    if (input.projectId === undefined) return json({ error: "A Project chat needs a projectId." }, 400);
    const session = await eva.createProjectSession({
      projectId: input.projectId,
      source: "web",
      ...(input.model === undefined ? {} : { model: input.model }),
      ...engine,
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
    return json(await eva.retryUndoPreview(decodeURIComponent(parts[2]), turnIndex));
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
      if (!known) eva.checkMessage(sessionId, text);
      const repeat = known && eva.sessions.startedClientId(sessionId, id);
      void eva.sessions.send(sessionId, text, "api", id === undefined ? {} : { clientId: id });
      return json({ accepted: true, repeat }, 202);
    }
    if (action === "fork") {
      const { atMessageId, files } = forkSchema.parse(await request.json());
      return json(await eva.forkChat(sessionId, atMessageId, files), 201);
    }
    if (action === "explain-step") {
      const result = await eva.explainStep(sessionId, explainStepSchema.parse(await request.json()));
      return result.ok ? json({ text: result.text }) : json({ error: result.reason }, 502);
    }
    if (action === "summary-chat") return json(await eva.continueFromSummary(sessionId, "web"), 201);
    if (action === "stop") {
      eva.sessions.get(sessionId);
      return json({ stopped: eva.sessions.stop(sessionId) });
    }
    if (action === "retry") {
      const { turnIndex, undo, files } = retrySchema.parse(await request.json());
      return json(
        files === undefined
          ? { session: await eva.retryTurn(sessionId, turnIndex, undo), notice: null }
          : await eva.retryChat(sessionId, turnIndex, files),
      );
    }
    if (action === "rename") {
      const { title } = renameSchema.parse(await request.json());
      return json(eva.sessions.rename(sessionId, title));
    }
    if (action === "auto-rename") {
      const { target } = autoRenameSchema.parse(await request.json());
      return json(await eva.renameAutomatically(sessionId, target));
    }
    if (action === "fork-name") {
      const { name } = forkNameSchema.parse(await request.json());
      return json(eva.sessions.nameFork(sessionId, name));
    }
    if (action === "delete-branch") return json(eva.sessions.deleteBranch(sessionId));
    if (action === "pin") return json(eva.pinPage(sessionId, pinSchema.parse(await request.json()).path));
    if (action === "seen") {
      const { turnCount } = seenSchema.parse(await request.json());
      return json(eva.sessions.markSeen(sessionId, turnCount));
    }
    if (action === "unread") return json(eva.sessions.markUnread(sessionId));
    if (action === "archive") {
      const { archived } = archiveSchema.parse(await request.json());
      return json(eva.sessions.setArchived(sessionId, archived));
    }
    if (action === "model") {
      const { model } = z.object({ model: modelSchema }).parse(await request.json());
      return json(eva.sessions.setModel(sessionId, model ?? eva.chatDefaults(eva.sessions.get(sessionId).mode).model));
    }
    if (action === "effort") {
      const { effort } = z.object({ effort: effortSchema }).parse(await request.json());
      return json(
        eva.sessions.setEffort(sessionId, effort ?? eva.chatDefaults(eva.sessions.get(sessionId).mode).effort),
      );
    }
    if (action === "engine") {
      const { engine } = z.object({ engine: engineSchema }).parse(await request.json());
      return json(eva.sessions.setEngine(sessionId, engine));
    }
  }
  if (
    method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "projects" &&
    parts[2] !== undefined &&
    parts[3] === "work"
  ) {
    const { request: work, reportToSessionId } = projectWorkSchema.parse(await request.json());
    const session = await eva.startProjectWork({
      projectId: decodeURIComponent(parts[2]),
      request: work,
      reportToSessionId: reportToSessionId ?? null,
    });
    return json({ sessionId: session.id, clone: session.clone }, 202);
  }
  if (
    method === "GET" &&
    parts[0] === "api" &&
    parts[1] === "projects" &&
    parts[2] !== undefined &&
    parts[3] === "setup"
  ) {
    return json(await eva.repositorySetup(decodeURIComponent(parts[2])));
  }
  if (
    method === "PUT" &&
    parts[0] === "api" &&
    parts[1] === "projects" &&
    parts[2] !== undefined &&
    parts[3] === "setup" &&
    parts[4] === "type" &&
    parts.length === 5
  ) {
    const { repository, type } = repositoryTypeSchema.parse(await request.json());
    return json(eva.setRepositoryType(decodeURIComponent(parts[2]), repository, type));
  }
  if (
    method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "projects" &&
    parts[2] !== undefined &&
    parts[3] === "setup" &&
    parts[4] === "fix" &&
    parts.length === 5
  ) {
    const { repository, items } = repositoryFixSchema.parse(await request.json());
    return json(await eva.fixRepository(decodeURIComponent(parts[2]), repository, items));
  }
  if (parts[0] === "api" && parts[1] === "projects" && parts[2] !== undefined && parts[3] === "file") {
    const projectId = decodeURIComponent(parts[2]);
    if (method === "GET") return json(eva.projectFile(projectId));
    if (method === "PUT") {
      const { version, text } = projectFileSchema.parse(await request.json());
      return json(eva.saveProjectFile(projectId, version, text));
    }
  }
  if (
    method === "PUT" &&
    parts[0] === "api" &&
    parts[1] === "projects" &&
    parts[2] !== undefined &&
    parts[3] === "details"
  ) {
    const { version, status, inUse, ...details } = projectDetailsSchema.parse(await request.json());
    const sent = readSentStatus(status, inUse);
    return json(
      eva.saveProjectDetails(decodeURIComponent(parts[2]), version, {
        ...details,
        status: sent.status,
        ...(sent.inUse === undefined ? {} : { inUse: sent.inUse }),
      }),
    );
  }
  if (
    method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "projects" &&
    parts[2] !== undefined &&
    parts[3] === "clones" &&
    parts[4] !== undefined
  ) {
    const projectId = decodeURIComponent(parts[2]);
    // A clone name is always `clone-<n>`, so it never equals "fetch" or "pull".
    if (parts.length === 5 && parts[4] === "fetch") return json(await eva.fetchClones(projectId));
    if (parts.length === 5 && parts[4] === "pull") return json(await eva.pullClones(projectId));
    const cloneName = decodeURIComponent(parts[4]);
    // Each repository of a clone has its own pull and push: `clones/<clone>/repos/<repository>/pull`.
    const repositoryName = parts[5] === "repos" && parts[6] !== undefined ? decodeURIComponent(parts[6]) : null;
    if (repositoryName !== null && parts.length === 8 && parts[7] === "pull") {
      await eva.pullClone(projectId, cloneName, repositoryName);
      return json({ ok: true });
    }
    if (repositoryName !== null && parts.length === 8 && parts[7] === "push") {
      const { note } = pushSchema.parse(await request.json());
      return json(await eva.pushClone(projectId, cloneName, repositoryName, note ?? ""));
    }
  }
  if (parts[0] === "api" && parts[1] === "projects" && parts[2] !== undefined && parts[3] === "clones") {
    const projectId = decodeURIComponent(parts[2]);
    if (method === "GET") return json(await eva.clones(projectId));
    if (method === "POST") return json(await eva.newClone(projectId), 201);
    if (method === "DELETE" && parts[4] !== undefined && parts.length === 5)
      return json(await eva.deleteClone(projectId, decodeURIComponent(parts[4])));
  }
  if (method === "POST" && url.pathname === "/api/transcribe") {
    // The audio stays in memory and in the transcriber's own temporary folder (lesson 123).
    const audio = new Uint8Array(await request.arrayBuffer());
    if (audio.byteLength > maxVoiceNoteBytes) return json({ error: "The voice note is too long." }, 413);
    return json({ text: await eva.transcribeVoiceNote(audio, voiceNoteId(url)) });
  }
  // The page reads how far its note is each second, while the request above waits for the text (#1303).
  if (method === "GET" && url.pathname === "/api/transcribe/progress") {
    const noteId = voiceNoteId(url);
    return json({ wait: noteId === null ? null : eva.voiceNoteWait(noteId) });
  }
  if (method === "POST" && url.pathname === "/api/files/received") {
    // The body is the file as it is, like a voice note: no multipart form to parse.
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > maxReceivedFileBytes) return json({ error: "Eva takes files up to 25 MB only." }, 413);
    return json(eva.receiveFile(url.searchParams.get("name") ?? "file", bytes, url.searchParams.get("session")), 201);
  }
  if (method === "GET" && url.pathname === "/api/files")
    return json(eva.browseFiles(url.searchParams.get("path") ?? ""));
  if (method === "GET" && url.pathname === "/api/files/search")
    return json(
      eva.searchFiles(
        url.searchParams.get("query") ?? "",
        url.searchParams.get("contents") === "true",
        url.searchParams.get("shareable") === "true",
      ),
    );
  if (method === "GET" && url.pathname === "/api/files/backlinks")
    return json(eva.fileBacklinks(url.searchParams.get("path") ?? ""));
  if (method === "POST" && url.pathname === "/api/files/existing") {
    const { paths } = existingFilesSchema.parse(await request.json());
    return json({ existing: eva.existingFiles(paths) });
  }
  // A vault file as the browser shows it, for "Open in a new tab" on the Files page (#1371).
  if (method === "GET" && parts[0] === "vault")
    return viewResponse(eva.viewFile(parts.slice(1).map(decodeURIComponent).join("/")));
  if (method === "GET" && url.pathname === "/api/files/download")
    return downloadResponse(eva.downloadFile(url.searchParams.get("path") ?? ""));
  if (method === "GET" && url.pathname === "/api/files/thumbnail") {
    const response = downloadResponse(await eva.fileThumbnail(url.searchParams.get("path") ?? ""));
    // A chat that opens again shows its previews with no new download. A changed image shows within an hour.
    response.headers.set("cache-control", "private, max-age=3600");
    return response;
  }
  if (method === "PUT" && url.pathname === "/api/files") {
    const { path, version, text } = vaultFileSchema.parse(await request.json());
    return json(eva.saveFile(path, version, text));
  }
  if (method === "GET" && url.pathname.startsWith("/api/life/") && (parts.length === 3 || parts.length === 4)) {
    // A browser that still runs the page from before #940 asks for the old kind name. It finds
    // each card by the kind of the entity, so the answer keeps the name that it asked for.
    const asked = decodeURIComponent(parts[2] ?? "");
    const kind = currentLifeKindName(asked);
    if (!isLifeKind(kind)) return json({ error: "No such kind of entity." }, 404);
    const named = <Entity extends { readonly kind: string }>(entity: Entity): Entity => ({ ...entity, kind: asked });
    if (parts[3] === undefined) return json(eva.lifeEntities(kind).map(named));
    const entity = eva.lifeEntity(kind, decodeURIComponent(parts[3]));
    return entity === null ? json({ error: "No such entity." }, 404) : json(named(entity));
  }
  if (method === "GET" && url.pathname === "/api/unsent-texts") return json(eva.unsentTexts.list());
  if (method === "PUT" && url.pathname.startsWith("/api/unsent-texts/")) {
    const key = unsentTextKeySchema.parse(decodeURIComponent(url.pathname.slice("/api/unsent-texts/".length)));
    const { text, keepEmpty, writer, base } = unsentTextSchema.parse(await request.json());
    // A late write of a deleted chat, such as at a page hide, must leave no text behind: an unknown chat answers 404.
    if (key !== newChatTextKey) eva.sessions.get(key);
    return json(eva.unsentTexts.set(key, text, keepEmpty, writer, base));
  }
  if (method === "GET" && url.pathname === "/api/files/favorites") return json(eva.favoriteFiles());
  if (method === "PUT" && url.pathname === "/api/files/favorites") {
    const { path, favorite } = favoriteSchema.parse(await request.json());
    return json(eva.setFavoriteFile(path, favorite));
  }
  if (method === "POST" && url.pathname === "/api/files/rename") {
    const { path, name } = vaultRenameSchema.parse(await request.json());
    return json(eva.renameFile(path, name));
  }
  if (method === "POST" && url.pathname === "/api/files/new") {
    const { folder, name, kind } = vaultNewEntrySchema.parse(await request.json());
    return json(eva.createFile(folder, name, kind), 201);
  }
  if (method === "POST" && url.pathname === "/api/files/delete")
    return json(eva.deleteFile(vaultFilePathSchema.parse(await request.json()).path));
  if (method === "POST" && url.pathname === "/api/files/duplicate")
    return json(eva.duplicateFile(vaultFilePathSchema.parse(await request.json()).path), 201);
  if (method === "GET" && url.pathname === "/api/settings") return json(eva.publicSettings());
  if (method === "GET" && url.pathname === "/api/settings/setup") return json(await eva.setupState());
  if (method === "PUT" && url.pathname === "/api/settings") {
    return json(eva.updateSettings(settingsPatchSchema.parse(await request.json())));
  }
  if (method === "GET" && url.pathname === "/api/trust") return json(eva.trust());
  if (method === "GET" && url.pathname === "/api/permissions") return json(eva.permissions());
  if (method === "DELETE" && url.pathname === "/api/trust/answers") {
    return json(eva.forgetTrustAnswer(trustAnswerSchema.parse(await request.json()).url));
  }
  if (parts[0] === "api" && parts[1] === "secrets" && parts.length === 3) {
    const name = pageSecretNames.find((candidate) => candidate === parts[2]);
    if (name === undefined) return json({ error: "The page cannot change this secret." }, 404);
    if (method === "PUT") return json(await eva.saveSecret(name, secretSchema.parse(await request.json()).value));
    if (method === "DELETE") return json(await eva.saveSecret(name, null));
  }
  if (method === "DELETE" && url.pathname === "/api/google/login") return json(await eva.logOutOfGoogle());
  if (method === "POST" && url.pathname.startsWith("/api/google/")) {
    if (url.pathname === "/api/google/login") return json(eva.startGoogleLogin());
    if (url.pathname === "/api/google/login/finish")
      return json(await eva.finishGoogleLogin(googleLoginSchema.parse(await request.json()).address));
  }
  if (method === "POST" && url.pathname === "/api/github/login") return json(await eva.startGitHubLogin());
  if (method === "POST" && url.pathname === "/api/github/login/finish") return json(await eva.finishGitHubLogin());
  if (method === "POST" && url.pathname === "/api/engines/claude-code/login") return json(await eva.startClaudeLogin());
  if (method === "POST" && url.pathname === "/api/engines/claude-code/login/finish")
    return json(await eva.finishClaudeLogin(claudeLoginSchema.parse(await request.json()).code));
  if (url.pathname === "/api/engines/pi/models" && method === "GET") return json(await eva.piModels());
  if (url.pathname === "/api/engines/pi/providers" && method === "GET") return json(await eva.piProviders());
  if (url.pathname.startsWith("/api/engines/pi/providers/") && method === "DELETE") {
    await eva.logOutOfPi(decodeURIComponent(url.pathname.slice("/api/engines/pi/providers/".length)));
    return json({ ok: true });
  }
  if (url.pathname === "/api/engines/pi/login") {
    if (method === "GET") return json(eva.piLoginState());
    if (method === "DELETE") {
      eva.stopPiLogin();
      return json(eva.piLoginState());
    }
    if (method === "POST") {
      const start = piLoginStartSchema.parse(await request.json());
      return json(await eva.startPiLogin(start.provider, start.method));
    }
  }
  if (method === "POST" && url.pathname === "/api/engines/pi/login/answer")
    return json(await eva.answerPiLogin(piLoginAnswerSchema.parse(await request.json()).text));
  if (method === "DELETE" && url.pathname === "/api/devices") return json({ removed: eva.deviceLogins.forgetAll() });
  if (method === "POST" && url.pathname === "/api/devices/allow") {
    // Only the label comes back: the device token reaches only the browser that asked.
    const label = eva.deviceLogins.allowByCode(deviceCodeSchema.parse(await request.json()).code);
    if (label === null)
      return json({ error: "No device waits with this code. Check it, or ask again on the page." }, 404);
    return json({ label });
  }
  if (method === "GET" && url.pathname === "/api/things") {
    const folder = url.searchParams.get("folder");
    if (folder === null || folder === "") return json({ error: "Name the folder." }, 400);
    return json(eva.thingList(folder, url.searchParams.get("finished") === "true"));
  }
  if (method === "GET" && url.pathname === "/api/things/thing") {
    const reference = url.searchParams.get("ref");
    if (reference === null || reference === "") return json({ error: "Name the Thing." }, 400);
    return json(eva.thingDetails(reference));
  }
  if (method === "POST" && url.pathname === "/api/things/change")
    return json(await eva.changeThing(thingChangeSchema.parse(await request.json())));
  if (method === "GET" && url.pathname === "/api/things/session") return json(eva.thingSession());
  if (method === "POST" && url.pathname === "/api/things/session")
    return json(await eva.changeThingSession(thingSessionSchema.parse(await request.json())));
  if (method === "POST" && url.pathname === "/api/things/changed") {
    // The command must not wait for Google: the calendar sync goes on after the answer.
    eva.thingsChanged(thingsReportSchema.parse(await request.json()));
    return json({}, 202);
  }
  if (method === "POST" && url.pathname === "/api/things/calendar-answer") {
    const { thingId, answer } = thingCalendarAnswerSchema.parse(await request.json());
    await eva.answerThingCalendar(thingId, answer);
    return json(eva.status());
  }
  if (method === "POST" && url.pathname === "/api/problems/hide") {
    const { key, until } = problemHideSchema.parse(await request.json());
    // The problem can clear between the page's poll and the tap.
    const result = until === undefined ? (eva.hideProblem(key) ? "hidden" : "not_open") : eva.snoozeProblem(key, until);
    if (result === "not_open") return json({ error: "This problem is not open anymore." }, 404);
    // A snooze time in the past comes from a wrong clock on the device.
    if (result === "past_time") return json({ error: "This time has passed. Check the clock of this device." }, 400);
    return json(eva.status());
  }
  if (method === "POST" && url.pathname === "/api/problems/show") {
    if (!eva.showProblem(problemKeySchema.parse(await request.json()).key))
      return json({ error: "This problem is not open anymore." }, 404);
    return json(eva.status());
  }
  if (method === "GET" && url.pathname === "/api/notifications") return json(eva.notifications());
  if (method === "POST" && url.pathname === "/api/notifications/read")
    return json(eva.markNotificationsRead(notificationsReadSchema.parse(await request.json())));
  if (method === "POST" && url.pathname === "/api/vault/sync") return json(await eva.syncVault());
  if (method === "GET" && url.pathname === "/api/vault/structure") {
    const structure = eva.vaultStructure();
    return structure === null ? json({ error: "No vault is configured." }, 409) : json(structure);
  }
  // The steps of a vault upgrade, which the `vault-upgrade` skill runs with `eva vault-upgrade` (#773).
  if (method === "POST" && url.pathname === "/api/vault/upgrade") {
    const { action } = vaultUpgradeSchema.parse(await request.json());
    return json({ text: await eva.upgradeVault(action) });
  }
  // The essential places that the vault lacks, and "Create them" (#1183). `eva vault-places create` runs the POST.
  if (url.pathname === "/api/vault/places") {
    if (method === "GET") return json({ missing: eva.missingVaultPlaces() ?? [] });
    if (method === "POST") return json(await eva.createVaultPlaces());
  }
  if (method === "GET" && url.pathname === "/api/vault/repositories") return json(await eva.vaultRepositories());
  if (method === "POST" && url.pathname === "/api/vault/clone")
    return json(await eva.cloneVault(vaultCloneSchema.parse(await request.json()).repository));
  if (method === "POST" && url.pathname === "/api/vault/create")
    return json(await eva.createVault(newVaultSchema.parse(await request.json())));
  if (method === "POST" && url.pathname === "/api/vault/push")
    return json(await eva.pushVault(vaultPushSchema.parse(await request.json()).repository));
  if (url.pathname.startsWith("/api/vault/secrets") || url.pathname === "/api/files/encrypted")
    return secretsRoute(request, url, eva, deviceToken);
  if (url.pathname === "/api/vault/conflicts") {
    if (method === "GET") return json(await eva.vaultConflicts());
    if (method === "POST") {
      const { path, choice } = conflictPickSchema.parse(await request.json());
      return json(await eva.resolveVaultConflict(path, choice));
    }
  }
  if (method === "POST" && url.pathname === "/api/hub") return json(await eva.becomeHub());
  if (method === "GET" && url.pathname === "/api/computers") return json(eva.computers());
  if (method === "POST" && url.pathname.startsWith("/api/remote-access/")) {
    const action = url.pathname.slice("/api/remote-access/".length);
    const access =
      action === "install" ? eva.installTailscale() : action === "sign-in" ? await eva.signInToTailscale() : undefined;
    if (access === null) return json({ error: "Phone access is off on this machine." }, 409);
    if (access !== undefined) return json(access);
  }
  if (url.pathname === "/api/update/engine") {
    if (method === "GET") return json(eva.engineUpdateStatus());
    if (method === "POST") {
      const status = eva.updateEngine();
      return status === null ? json({ error: "No claude program was found." }, 409) : json(status);
    }
  }
  if (method === "GET" && url.pathname === "/api/update/changelog") return json(await eva.changelog());
  if (url.pathname === "/api/update" || url.pathname === "/api/update/check") {
    if (method === "GET" && url.pathname === "/api/update") return json(eva.updateStatus());
    if (method === "POST") {
      const status =
        url.pathname === "/api/update"
          ? await eva.updateNow(updateSchema.parse(await optionalJson(request)).version)
          : updateCheckSchema.parse(await optionalJson(request)).ifStale === true
            ? await eva.checkForUpdateIfStale()
            : await eva.checkForUpdate();
      return status === null ? json({ error: "This Eva has no update channel." }, 409) : json(status);
    }
  }
  if (method === "POST" && url.pathname === "/api/tools/install")
    return json(await eva.installTool(toolInstallSchema.parse(await request.json()).program));
  if (method === "POST" && url.pathname === "/api/voice-notes/install") return json(await eva.installVoiceNotes());
  if (method === "GET" && url.pathname === "/api/voice-models") return json(eva.voiceModels.list());
  // A choice only starts a download, and the page reads its share from the list.
  // A model id has only letters, digits and dashes, so it needs no decode.
  const voiceModel = /^\/api\/voice-models\/([a-z0-9-]+)$/.exec(url.pathname)?.[1];
  if (voiceModel !== undefined && method === "POST") return json(eva.voiceModels.choose(voiceModel));
  if (voiceModel !== undefined && method === "DELETE") return json(eva.voiceModels.remove(voiceModel));
  if (method === "POST" && url.pathname === "/api/speech") {
    const part = speechSchema.parse(await request.json());
    if (part.text.length > maxSpokenCharacters) return json({ error: "The part is too long to read." }, 413);
    // The audio stays in memory: no lasting file holds it (lesson 123).
    const audio = await eva.speakText(
      part.text,
      {
        ...(part.language === undefined ? {} : { language: part.language }),
        ...(part.voice === undefined ? {} : { voice: part.voice }),
      },
      // A page that stops reading drops its request, and a part that waits in the queue never runs.
      request.signal,
    );
    return new Response(audio, { headers: { "content-type": "audio/wav", "cache-control": "no-store" } });
  }
  if (method === "POST" && url.pathname === "/api/speech/install") return json(await eva.installReadAloud());
  if (method === "GET" && url.pathname === "/api/speech-voices") return json(eva.speechVoices.list());
  // A voice id has only letters, digits, dashes and underscores, so it needs no decode, and is never a path.
  const speechVoice = /^\/api\/speech-voices\/([A-Za-z0-9_-]+)$/.exec(url.pathname)?.[1];
  if (speechVoice !== undefined && method === "POST") return json(eva.speechVoices.choose(speechVoice));
  if (speechVoice !== undefined && method === "DELETE") return json(eva.speechVoices.remove(speechVoice));
  if (method === "GET" && url.pathname === "/api/logs") {
    const query = logsQuerySchema.parse({
      level: url.searchParams.get("level") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    return json(eva.recentLogs({ minimumLevel: query.level, limit: query.limit }));
  }
  if (method === "POST" && url.pathname === "/api/restart") {
    eva.restart();
    return json({ restarting: true }, 202);
  }
  if (method === "POST" && parts[0] === "api" && parts[1] === "checks" && parts[2] !== undefined) {
    const name = checkNames.find((candidate) => candidate === parts[2]);
    if (name === undefined) return json({ error: "No such check." }, 404);
    return json(await eva.runCheck(name));
  }
  if (url.pathname === "/api/location") {
    if (method === "GET") {
      const place = eva.currentPlace();
      // The old names stay for one release, for a web app or a script from before #689.
      const withOldNames = place === null ? null : { ...place, lat: place.latitude, lon: place.longitude };
      return json({ place: withOldNames, isHub: eva.role() === "hub", nearHome: eva.nearHome() });
    }
    if (method === "POST") {
      const { takenAt, latitude, longitude, accuracy } = locationSchema.parse(await request.json());
      const point = { latitude, longitude, accuracy };
      return json({ saved: eva.saveLocation(point, "web", new Date(takenAt), false) });
    }
  }
  if (url.pathname.startsWith("/api/push")) return pushRoute(request, method, url.pathname, eva, deviceToken);
  if (method === "GET" && url.pathname === "/api/notifications/recent") {
    return json({ alerts: eva.recentNotifications() });
  }
  // The worker of #360 names its device in the body, so it reads only the alerts that went to it.
  if (method === "POST" && url.pathname === "/api/notifications/recent") {
    const { endpoint } = pushEndpointSchema.parse(await request.json());
    return json({ alerts: eva.recentNotifications(endpoint) });
  }
  if (url.pathname === "/api/chat-names") return chatNamesRoute(request, method, eva);
  if (parts[0] === "api" && parts[1] === "composer-menu" && parts.length <= 4) {
    return composerMenuRoute(request, method, parts.slice(2).join("/"), eva);
  }
  if (parts[0] === "api" && parts[1] === "assistant-rules" && parts.length <= 3) {
    return assistantRulesRoute(request, method, parts[2], eva);
  }
  if (method === "GET" && url.pathname === "/api/about-me") {
    const facts = await eva.personalFacts();
    return facts === null ? json({ error: "No vault is configured." }, 409) : json(facts);
  }
  if (url.pathname === "/api/template-parts") return templatePartsRoute(request, method, eva);
  if (parts[0] === "api" && parts[1] === "schedules") return schedulesRoute(request, method, parts[2], eva);
  if (
    method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "approvals" &&
    parts[3] === "explain" &&
    parts.length === 4
  ) {
    const result = await eva.explainApproval(decodeURIComponent(parts[2] ?? ""));
    return result.ok ? json({ text: result.text }) : json({ error: result.reason }, 502);
  }
  if (method === "POST" && parts[0] === "api" && parts[1] === "approvals" && parts[2] !== undefined) {
    const { answer, answers } = approvalAnswerSchema.parse(await request.json());
    const requestId = decodeURIComponent(parts[2]);
    if (answer === "always") {
      if (answers !== undefined) throw new EvaError("approval_invalid", "Do not ask again takes no answers.");
      eva.allowApprovalAlways(requestId);
      return new Response(null, { status: 204 });
    }
    // zod gives an absent text as undefined, and the core type has no undefined value.
    const fitted = answers?.map(({ selected, other }) => (other === undefined ? { selected } : { selected, other }));
    eva.sessions.answerApproval(requestId, answer, fitted);
    return new Response(null, { status: 204 });
  }
  return json({ error: "Not found." }, 404);
}

/**
 * The devices that get Eva's notifications: the key, the list, a new device, its kinds, a removal,
 * a page in view and a test.
 */
async function pushRoute(
  request: Request,
  method: string,
  path: string,
  eva: Eva,
  deviceToken: string | null,
): Promise<Response> {
  if (method === "GET" && path === "/api/push") return json({ ...eva.pushKey(), devices: eva.pushDevices() });
  if (method === "POST" && path === "/api/push/devices") {
    const { subscription, label } = pushDeviceSchema.parse(await request.json());
    eva.subscribePush(subscription, label, deviceToken);
    return json({ devices: eva.pushDevices() });
  }
  if (method === "PATCH" && path === "/api/push/devices") {
    const { endpoint, kinds } = pushKindsSchema.parse(await request.json());
    if (!eva.setPushKinds(endpoint, kinds)) return json({ error: "This device gets no notifications." }, 404);
    return json({ devices: eva.pushDevices() });
  }
  if (method === "POST" && path === "/api/push/in-view") {
    const { endpoint, pageId, inView, chats, active } = pushInViewSchema.parse(await request.json());
    if (!eva.markPushInView(endpoint, pageId, inView, chats, active ?? false)) {
      return json({ error: "This device gets no notifications." }, 404);
    }
    return new Response(null, { status: 204 });
  }
  if (method === "DELETE" && path === "/api/push/devices") {
    const { endpoint } = pushEndpointSchema.parse(await request.json());
    eva.unsubscribePush(endpoint);
    return json({ devices: eva.pushDevices() });
  }
  if (method === "POST" && path === "/api/push/test") {
    await eva.testPush();
    return new Response(null, { status: 204 });
  }
  return json({ error: "Not found." }, 404);
}

/**
 * The person's rules for chat names, in `.eva/settings/chat-names.md`: read or replace (issue 50). The answer also
 * gives Eva's default rules, which apply without rules, and whether a model names the chats (#1288).
 */
async function chatNamesRoute(request: Request, method: string, eva: Eva): Promise<Response> {
  const chatNames = eva.chatNames;
  if (chatNames === null) return json({ error: "No vault is configured." }, 409);
  const answer = (): Response =>
    json({ rules: chatNames.rules(), defaultRules: defaultChatNameRules, enabled: chatNames.enabled() });
  if (method === "GET") return answer();
  if (method === "PUT") {
    const { rules } = chatNameRulesSchema.parse(await request.json());
    chatNames.saveRules(rules);
    return answer();
  }
  return json({ error: "Not found." }, 404);
}

/** The text actions and saved prompts of the message box: list, save, remove, or run an action (issue 661). */
async function composerMenuRoute(request: Request, method: string, action: string, eva: Eva): Promise<Response> {
  const menu = eva.composerMenu;
  if (menu === null) return json({ error: "No vault is configured." }, 409);
  if (method === "GET" && action === "") return json(menu.list());
  if (method === "PUT" && action === "text-actions") {
    const { previousName, ...item } = textActionSchema.parse(await request.json());
    menu.saveTextAction(previousName === undefined ? item : { ...item, previousName });
    return json(menu.list());
  }
  if (method === "DELETE" && action === "text-actions") {
    menu.removeTextAction(menuItemNameSchema.parse(await request.json()).name);
    return json(menu.list());
  }
  if (method === "PUT" && action === "saved-prompts") {
    const { previousName, ...item } = savedPromptSchema.parse(await request.json());
    menu.savePrompt(previousName === undefined ? item : { ...item, previousName });
    return json(menu.list());
  }
  if (method === "DELETE" && action === "saved-prompts") {
    menu.removePrompt(menuItemNameSchema.parse(await request.json()).name);
    return json(menu.list());
  }
  if (method === "POST" && action === "text-actions/run") {
    const run = textActionRunSchema.parse(await request.json());
    // A closed page stops the call, so a person who left does not pay for it.
    const result = await menu.runTextAction({ ...run, signal: request.signal });
    if (!result.ok) throw new EvaError("engine_failed", result.reason);
    return json({ text: result.text });
  }
  return json({ error: "Not found." }, 404);
}

/** The person's rules for Eva, in `.eva/assistant.md`: read, replace, or restore the default. */
async function assistantRulesRoute(
  request: Request,
  method: string,
  action: string | undefined,
  eva: Eva,
): Promise<Response> {
  const rules = eva.assistantRules;
  if (rules === null) return json({ error: "No vault is configured." }, 409);
  if (method === "GET" && action === undefined) return json(rules.read());
  if (method === "PUT" && action === undefined) {
    const { version, text } = assistantRulesSchema.parse(await request.json());
    return json(rules.save(version, text));
  }
  if (method === "POST" && action === "restore") {
    const { version, backup } = restoreRulesSchema.parse(await request.json());
    return json(rules.restoreDefault(version, backup));
  }
  return json({ error: "Not found." }, 404);
}

/** The vault's template parts, such as the text actions: their states, and the person's choice for one that differs. */
async function templatePartsRoute(request: Request, method: string, eva: Eva): Promise<Response> {
  if (method !== "GET" && method !== "POST") return json({ error: "Not found." }, 404);
  const listed = eva.templateParts();
  if (listed === null) return json({ error: "No vault is configured." }, 409);
  if (method === "GET") return json(listed);
  const { path, choice } = templateChoiceSchema.parse(await request.json());
  return json({ parts: eva.chooseTemplateVersion(path, choice), canChoose: true });
}

/** The schedules of `.eva/schedules.json`: list, add or replace, edit, turn off or on, remove. */
async function schedulesRoute(
  request: Request,
  method: string,
  scheduleId: string | undefined,
  eva: Eva,
): Promise<Response> {
  const schedules = eva.schedules;
  if (schedules === null) return json({ error: "No vault is configured." }, 409);
  if (method === "GET" && scheduleId === undefined) return json(schedules.list());
  if (method === "POST" && scheduleId === undefined) {
    return json(schedules.save(scheduleEntrySchema.parse(await request.json())), 201);
  }
  if (method === "PATCH" && scheduleId !== undefined) {
    const change = scheduleChangeSchema.parse(await request.json());
    if ("fields" in change) {
      const edited = schedules.edit(decodeURIComponent(scheduleId), change.fields);
      return edited === null ? json({ error: "No such schedule." }, 404) : json(edited);
    }
    return schedules.setEnabled(decodeURIComponent(scheduleId), change.enabled)
      ? new Response(null, { status: 204 })
      : json({ error: "No such schedule." }, 404);
  }
  if (method === "DELETE" && scheduleId !== undefined) {
    return schedules.remove(decodeURIComponent(scheduleId))
      ? new Response(null, { status: 204 })
      : json({ error: "No such schedule." }, 404);
  }
  return json({ error: "Not found." }, 404);
}

/** The routes that carry the id of a pending device login, which lets a browser in. */
const deviceLoginIdPrefixes = ["/api/login/device/", "/api/devices/requests/"] as const;

/** The path of a request for the log, without the id of a pending device login. */
export function loggedPath(pathname: string): string {
  const prefix = deviceLoginIdPrefixes.find((each) => pathname.startsWith(each));
  return prefix === undefined ? pathname : `${prefix}…`;
}

/** An EvaError message can hold a value from the request or from git, so it is redacted first (lesson 95). */
function errorResponse(error: unknown, request: Request, options: LocalApiOptions): Response {
  const eva = options.eva;
  // `decodeURIComponent` throws on a bad `%` escape in a path. That is the client's fault, not Eva's.
  if (error instanceof URIError) return json({ error: "The address is invalid." }, 400);
  if (error instanceof z.ZodError || error instanceof SyntaxError)
    return json({ error: "The request body is invalid." }, 400);
  if (!isEvaError(error)) {
    // A bug: the answer stays generic. `/logs` shows the route and the first line of the reason on
    // the phone; the log file keeps the whole stack.
    options.logger?.log("error", `A request failed: ${request.method} ${loggedPath(new URL(request.url).pathname)}`, {
      reason: eva.redact(error instanceof Error ? (error.stack ?? error.message) : String(error)),
    });
    return json({ error: "Eva failed to handle the request." }, 500);
  }
  // The code lets a page tell one failure from another that shares its status.
  const body = { error: eva.redact(error.message), code: error.code };
  if (
    isEvaError(error, "session_not_found") ||
    isEvaError(error, "project_not_found") ||
    isEvaError(error, "file_not_found") ||
    isEvaError(error, "widget_not_found") ||
    isEvaError(error, "thing_not_found")
  )
    return json(body, 404);
  if (
    isEvaError(error, "config_invalid") ||
    isEvaError(error, "schedule_invalid") ||
    isEvaError(error, "project_invalid") ||
    isEvaError(error, "title_invalid") ||
    isEvaError(error, "menu_item_invalid") ||
    isEvaError(error, "approval_invalid") ||
    isEvaError(error, "widget_invalid") ||
    isEvaError(error, "thing_invalid")
  )
    return json(body, 400);
  if (isEvaError(error, "vault_password_invalid") || isEvaError(error, "vault_password_wrong")) return json(body, 400);
  if (isEvaError(error, "rate_limited")) return json(body, 429);
  // The page asks for the vault password on this code (#707).
  if (isEvaError(error, "setting_forbidden") || isEvaError(error, "vault_locked")) return json(body, 403);
  return json(body, 409);
}

/**
 * The account that may ask for a device login: an allowed Tailscale account, or this computer
 * itself, or null. A local program can forge the Tailscale header, so the account never
 * authenticates a request alone.
 */
function deviceLoginAccount(request: Request, options: LocalApiOptions): string | null {
  // Any program here can reach this address, but only a person at Eva's terminal can allow its code.
  if (isLocalRequest(request)) return localAccount;
  const identity = request.headers.get("tailscale-user-login");
  return identity !== null && allowedIdentities(options).includes(identity) ? identity : null;
}

/**
 * A request of a program on this computer. `tailscale serve` passes the Host header through and
 * adds X-Forwarded-For, so a forwarded request is remote whatever its host. A local program can
 * forge these headers too, but they only make it look remote, which grants nothing.
 */
function isLocalRequest(request: Request): boolean {
  const host = hostNameOf(request.headers.get("host"));
  return (
    (host === "127.0.0.1" || host === "localhost") &&
    request.headers.get("tailscale-user-login") === null &&
    request.headers.get("x-forwarded-for") === null &&
    request.headers.get("x-forwarded-proto") === null
  );
}

function allowedHostNames(options: LocalApiOptions): Set<string> {
  const tailnetHost = options.tailnet?.()?.hostName ?? null;
  return new Set(
    ["127.0.0.1", "localhost", ...options.extraHosts, ...(tailnetHost === null ? [] : [tailnetHost])].map((host) =>
      host.toLowerCase(),
    ),
  );
}

function allowedIdentities(options: LocalApiOptions): readonly string[] {
  if (options.allowedTailscaleIdentities.length > 0) return options.allowedTailscaleIdentities;
  const owner = options.tailnet?.()?.ownerLogin ?? null;
  return owner === null ? [] : [owner];
}

function hasValidToken(request: Request, token: string): boolean {
  const authorization = request.headers.get("authorization");
  const bearer = authorization?.startsWith("Bearer ") === true ? authorization.slice("Bearer ".length) : null;
  const cookie = cookieValue(request, tokenCookie);
  return [bearer, cookie].some((candidate) => candidate !== null && sameText(candidate, token));
}

function hasValidDeviceCookie(request: Request, eva: Eva): boolean {
  const deviceToken = cookieValue(request, deviceCookie);
  return deviceToken !== null && eva.deviceLogins.isValidToken(deviceToken);
}

function cookieValue(request: Request, name: string): string | null {
  return new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(request.headers.get("cookie") ?? "")?.[1] ?? null;
}

/** A strict, HTTP-only cookie; Secure when `tailscale serve` forwards HTTPS. Max-Age 0 clears it. */
function cookieHeader(request: Request, name: string, value: string, maxAgeSeconds: number): string {
  const secure = request.headers.get("x-forwarded-proto") === "https" ? "; Secure" : "";
  return `${name}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${String(maxAgeSeconds)}${secure}`;
}

function sameText(first: string, second: string): boolean {
  const a = Buffer.from(first);
  const b = Buffer.from(second);
  return a.length === b.length && timingSafeEqual(a, b);
}

function hostNameOf(hostHeader: string | null): string | null {
  if (hostHeader === null || hostHeader.length === 0) return null;
  return hostHeader
    .replace(/:\d+$/, "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
}

function safeHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

/**
 * The routes of the vault's encryption (#707). Only a device's own request decrypts: a request
 * with the local API token has no device token. A decrypted text is never redacted, logged or put
 * in an event, and no browser or proxy may keep it.
 */
async function secretsRoute(request: Request, url: URL, eva: Eva, deviceToken: string | null): Promise<Response> {
  const encryption = eva.encryption;
  const secret = request.headers.get(unlockHeader);
  const method = request.method;
  const path = url.pathname;
  const noStore = (body: unknown): Response => Response.json(body, { headers: { "cache-control": "no-store" } });
  if (method === "GET" && path === "/api/vault/secrets") return noStore(encryption.status(deviceToken, secret));
  if (method === "POST" && path === "/api/vault/secrets/password") {
    await encryption.setPassword(deviceToken, passwordSchema.parse(await request.json()).password);
    return noStore(encryption.status(deviceToken, secret));
  }
  if (method === "POST" && path === "/api/vault/secrets/unlock")
    return noStore({
      secret: await encryption.unlock(deviceToken, passwordSchema.parse(await request.json()).password),
    });
  if (method === "POST" && path === "/api/vault/secrets/lock") {
    encryption.lock(deviceToken);
    return noStore(encryption.status(deviceToken, null));
  }
  if (method === "PUT" && path === "/api/vault/secrets/patterns") {
    await encryption.setPatterns(deviceToken, secret, secretPatternsSchema.parse(await request.json()));
    return noStore(encryption.status(deviceToken, secret));
  }
  if (method === "POST" && path === "/api/vault/secrets/confirm")
    return noStore({
      decrypted: await encryption.confirmRemovals(deviceToken, secret, confirmSchema.parse(await request.json())),
    });
  // A new password makes a new key, which locks every device (#775). An older page calls `new-key`.
  if (method === "POST" && (path === "/api/vault/secrets/change-password" || path === "/api/vault/secrets/new-key")) {
    await encryption.changePassword(deviceToken, secret, passwordSchema.parse(await request.json()).password);
    return noStore(encryption.status(deviceToken, null));
  }
  // The Encrypt question asks first, so it can say that old plain versions stay on the remote (#1110).
  if (method === "GET" && path === "/api/vault/secrets/plain-history")
    return noStore(await eva.plainHistoryOf(url.searchParams.get("path") ?? ""));
  // A file that the person encrypts from the Files page: it commits and pushes, so it needs no idle limit (#1108).
  if (method === "POST" && path === "/api/vault/secrets/encrypt-file")
    return noStore(await eva.encryptVaultFile(vaultFilePathSchema.parse(await request.json()).path));
  // Only an unlocked device decrypts: the token alone gets no key (#1109).
  if (method === "POST" && path === "/api/vault/secrets/decrypt-file")
    return noStore(
      await eva.decryptVaultFile(deviceToken, secret, vaultFilePathSchema.parse(await request.json()).path),
    );
  if (method === "POST" && path === "/api/vault/secrets/accept-key") {
    await encryption.acceptKey(deviceToken, secret);
    return noStore(encryption.status(deviceToken, secret));
  }
  if (method === "GET" && path === "/api/files/encrypted") {
    const filePath = url.searchParams.get("path") ?? "";
    const opened = encryption.readFile(deviceToken, secret, filePath);
    if (opened.kind === "text") return noStore({ text: opened.text, version: opened.version });
    const name = filePath.split("/").at(-1) ?? "file";
    const response = downloadResponse({ name, bytes: new Uint8Array(opened.bytes), zip: false });
    response.headers.set("cache-control", "no-store");
    return response;
  }
  if (method === "PUT" && path === "/api/files/encrypted") {
    const { path: filePath, text, version } = encryptedSaveSchema.parse(await request.json());
    await encryption.saveFile(deviceToken, secret, filePath, text, version);
    return noStore({ saved: true });
  }
  return json({ error: "Not found." }, 404);
}

/**
 * A saved file, never a shown page: a vault HTML file must not run as Eva's page. The plain name
 * is for an old browser, so a quote or an accent there turns into `_`.
 */
/**
 * The raster image types that a chat shows from this route (#1302). Safari may refuse an image sent
 * as plain bytes. An SVG stays out: it can run scripts.
 */
const imageTypes: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
};

function downloadType(download: VaultDownload): string {
  if (download.zip) return "application/zip";
  const extension = /\.([^.]+)$/.exec(download.name)?.[1]?.toLowerCase() ?? "";
  return imageTypes[extension] ?? "application/octet-stream";
}

function downloadResponse(download: VaultDownload): Response {
  const plainName = download.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return new Response(download.bytes, {
    headers: {
      "content-type": downloadType(download),
      "content-disposition": `attachment; filename="${plainName}"; filename*=UTF-8''${headerName(download.name)}`,
      "x-content-type-options": "nosniff",
    },
  });
}

/** The types that a browser shows in a tab of its own (#1371). Another file shows as text, or downloads. */
const viewTypes: Readonly<Record<string, string>> = {
  ...imageTypes,
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  wav: "audio/wav",
  mp4: "video/mp4",
  webm: "video/webm",
};

/** The types that can run a script. They get the sandbox, so a vault file never acts as the person. */
const activeViewTypes: ReadonlySet<string> = new Set(["text/html; charset=utf-8", "image/svg+xml"]);

/**
 * A vault file in a tab of its own: the browser renders it. A PDF and a media file get no policy:
 * they run no script, and a browser refuses its PDF viewer in a sandbox. Markdown, JSON and any other
 * text show as plain text, and `nosniff` keeps them from running as a page.
 */
function viewResponse(download: VaultDownload): Response {
  const extension = /\.([^.]+)$/.exec(download.name)?.[1]?.toLowerCase() ?? "";
  const known = viewTypes[extension];
  const type = known ?? (textOf(download.bytes) === null ? null : "text/plain; charset=utf-8");
  const response = downloadResponse(download);
  response.headers.set("cache-control", "no-store");
  if (type === null) return response;
  response.headers.set("content-type", type);
  response.headers.set(
    "content-disposition",
    response.headers.get("content-disposition")?.replace(/^attachment;/, "inline;") ?? "inline",
  );
  if (activeViewTypes.has(type)) response.headers.set("content-security-policy", vaultFilePolicy());
  return response;
}

/** The RFC 5987 form of a header value: `encodeURIComponent` leaves `'`, `(`, `)` and `*` as they are. */
function headerName(name: string): string {
  return encodeURIComponent(name).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** A route value must be a Response: the single executable refuses a `Bun.file` there. */
function staticFile(path: string, contentType: string): Response {
  return new Response(readFileSync(path), { headers: { "content-type": contentType } });
}

/** The JSON body, or `{}` for none: older scripts post to /api/update with no body. */
async function optionalJson(request: Request): Promise<unknown> {
  const text = await request.text();
  return text.trim() === "" ? {} : (JSON.parse(text) as unknown);
}

/** The account comes from a header, so it is redacted like any outside text. */
function redactedRequest(request: DeviceLoginRequest, eva: Eva): DeviceLoginRequest {
  return { ...request, account: eva.redact(request.account) };
}
