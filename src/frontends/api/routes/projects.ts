import { z } from "zod";
import { parseProjectQuery } from "../../../core/projects/project-catalog.ts";
import {
  oldProjectStatuses,
  projectStatuses,
  projectStatusFilters,
  type ProjectStatus,
} from "../../../shared/project-statuses.ts";
import { projectTypes } from "../../../shared/project-types.ts";
import { repositoryCatalog, type RepositoryTypeName } from "../../../core/projects/repository-catalog.ts";
import { json } from "../json-response.ts";
import { projectFileSchema } from "../shared-schemas.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

/** An older open page can still filter by `idea`, which reads as paused now (#859). */
const statusSchema = z
  .enum([...projectStatusFilters, "idea"])
  .transform((status) => (status === "idea" ? "paused" : status))
  .optional();
const pushSchema = z.object({ note: z.string().max(10_000).optional() });
const projectWorkSchema = z.object({ request: z.string().min(1), reportToSessionId: z.string().min(1).optional() });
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

async function route({ request, url, method, parts, eva }: RouteContext): Promise<Response | null> {
  if (method === "GET" && url.pathname === "/api/projects") {
    const status = statusSchema.parse(url.searchParams.get("status") ?? undefined);
    const tag = url.searchParams.get("tag");
    // Read the filter words here: the CLI sends its words as they are.
    const query = parseProjectQuery(url.searchParams.get("text") ?? "");
    return json(
      eva.projects.list({
        ...query,
        ...(status === undefined ? {} : { status }),
        ...(tag === null ? {} : { tag }),
      }),
    );
  }
  if (method === "POST" && url.pathname === "/api/projects")
    return json(await eva.projects.create(newProjectSchema.parse(await request.json())), 201);
  if (
    method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "projects" &&
    parts[2] !== undefined &&
    parts[3] === "work"
  ) {
    const { request: work, reportToSessionId } = projectWorkSchema.parse(await request.json());
    const session = await eva.projectWork.start({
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
    return json(await eva.projectWork.repositorySetup(decodeURIComponent(parts[2])));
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
    return json(eva.projectWork.setRepositoryType(decodeURIComponent(parts[2]), repository, type));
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
    return json(await eva.projectWork.fixRepository(decodeURIComponent(parts[2]), repository, items));
  }
  if (parts[0] === "api" && parts[1] === "projects" && parts[2] !== undefined && parts[3] === "file") {
    const projectId = decodeURIComponent(parts[2]);
    if (method === "GET") return json(eva.projectWork.projectFile(projectId));
    if (method === "PUT") {
      const { version, text } = projectFileSchema.parse(await request.json());
      return json(eva.projectWork.saveProjectFile(projectId, version, text));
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
      eva.projectWork.saveProjectDetails(decodeURIComponent(parts[2]), version, {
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
    if (parts.length === 5 && parts[4] === "fetch") return json(await eva.projectWork.fetchClones(projectId));
    if (parts.length === 5 && parts[4] === "pull") return json(await eva.projectWork.pullClones(projectId));
    const cloneName = decodeURIComponent(parts[4]);
    // Each repository of a clone has its own pull and push: `clones/<clone>/repos/<repository>/pull`.
    const repositoryName = parts[5] === "repos" && parts[6] !== undefined ? decodeURIComponent(parts[6]) : null;
    if (repositoryName !== null && parts.length === 8 && parts[7] === "pull") {
      await eva.projectWork.pullClone(projectId, cloneName, repositoryName);
      return json({ ok: true });
    }
    if (repositoryName !== null && parts.length === 8 && parts[7] === "push") {
      const { note } = pushSchema.parse(await request.json());
      return json(await eva.projectWork.pushClone(projectId, cloneName, repositoryName, note ?? ""));
    }
  }
  if (parts[0] === "api" && parts[1] === "projects" && parts[2] !== undefined && parts[3] === "clones") {
    const projectId = decodeURIComponent(parts[2]);
    if (method === "GET") return json(await eva.projectWork.clones(projectId));
    if (method === "POST") return json(await eva.projectWork.newClone(projectId), 201);
    if (method === "DELETE" && parts[4] !== undefined && parts.length === 5)
      return json(await eva.projectWork.deleteClone(projectId, decodeURIComponent(parts[4])));
  }
  return null;
}

/** Long network steps and new clones. */
function waitsLong(path: string, method: string): boolean {
  return (
    // A new repository's setup and the direct fixes run many GitHub calls, and the setup a clone (#681).
    (path === "/api/projects" && method === "POST") ||
    path.endsWith("/setup/fix") ||
    // A project's work may wait for a new clone, and a clone may take 10 minutes. Every other
    // POST to a project's clones runs git's network steps (#1076).
    (method === "POST" && /^\/api\/projects\/[^/]+\/(work|clones(\/.*)?)$/.test(path))
  );
}

export const projectRoutes: RouteModule = { route, waitsLong };
