/**
 * Finds the projects of a vault and reads their front matter.
 * A broken field is a warning on the project, never an exception (lesson 54).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { listClones } from "./clones.ts";
import { EvaError } from "../../shared/errors.ts";
import {
  oldProjectStatuses,
  projectStatuses,
  projectStatusFilters,
  type ProjectStatus,
  type ProjectStatusFilter,
} from "../../shared/project-statuses.ts";
import { projectTypeNoun, projectTypes, worksInClones, type ProjectType } from "../../shared/project-types.ts";
import { parseProjectId, type ParsedProjectId } from "./project-id.ts";

export interface ProjectFrontMatter {
  readonly created: string | null;
  readonly status: ProjectStatus | null;
  /** True when the `in-use` key is `true`: the person uses the project now, whatever its status (#859). */
  readonly inUse: boolean;
  /** The day the project closed, from the `closed` key, as the person wrote it (#826). */
  readonly closed: string | null;
  readonly repos: readonly string[];
  readonly tags: readonly string[];
  /** The other names that the person uses for the project, from the `aliases` key. */
  readonly aliases: readonly string[];
  readonly legacyId: string | null;
  /** The type name of each repository address of `repos`, from the `repo_types` key (#681). */
  readonly repoTypes: Readonly<Record<string, string>>;
  /**
   * From the `type` key. No key, or a value that Eva does not know, reads as software when the
   * project lists `repos`, and as general when it lists none (#768).
   */
  readonly type: ProjectType;
  /** The one line that says what the project holds, cut to 300 characters (#769). */
  readonly summary: string | null;
  /** The `pinned` value as text, such as `false`, or null. The pinned block reads it. */
  readonly pinned: string | null;
  /** The main place where the result is used, such as a website or a store page: one http or https URL. */
  readonly result: string | null;
  /** Every key Eva does not know, kept as it is. */
  readonly extra: Readonly<Record<string, unknown>>;
}

export interface FrontMatterResult {
  readonly frontMatter: ProjectFrontMatter | null;
  readonly warnings: readonly string[];
}

export interface Project {
  readonly id: string;
  readonly path: string;
  readonly parsedId: ParsedProjectId;
  readonly frontMatter: ProjectFrontMatter;
  readonly title: string;
  /** The `summary`, or else the first paragraph after the title, in one line. */
  readonly description: string | null;
  /**
   * The folder in the vault, such as `Projects/<id>`. Null for a project in an extra root: the Files
   * page shows only the vault.
   */
  readonly vaultFolder: string | null;
  /** The names of the clone folders in `repos/`, so a page can match chats to clones. */
  readonly clones: readonly string[];
  readonly warnings: readonly string[];
}

/** The project of a request. Throws `project_not_found` for an unknown id. */
export function findProject(projects: () => Project[], projectId: string): Project {
  const project = projects().find((candidate) => candidate.id === projectId);
  if (project === undefined) throw new EvaError("project_not_found", `No project ${projectId} in the vault.`);
  return project;
}

/**
 * A general project and a specialist save their work in the vault, so they never get a clone (#703,
 * #768). Null names no type, for a chat whose project Eva did not read.
 */
export function noClones(type: ProjectType | null): EvaError {
  const subject = type === null ? "This project" : projectTypeNoun(type, true);
  return new EvaError("project_invalid", `${subject} has no clones: its chats work in the project folder.`);
}

const statuses: readonly string[] = projectStatuses;
/** "active, paused or closed", for a warning and for the comment after `status:`. */
export const statusListText = `${projectStatuses.slice(0, -1).join(", ")} or ${projectStatuses.at(-1) ?? ""}`;
const statusFilters: readonly string[] = projectStatusFilters;
/** The front matter keys that Eva reads. Every other key stays in `extra`. */
export const projectFrontMatterKeys = [
  "created",
  "status",
  "in-use",
  "closed",
  "repos",
  "tags",
  "aliases",
  "legacy_id",
  "repo_types",
  "type",
  "summary",
  "pinned",
  "result",
] as const;
const knownKeys: ReadonlySet<string> = new Set(projectFrontMatterKeys);
/** The warning of a `repo_types` value that is not a map of text values. */
export const repoTypesWarning = "repo_types must map each repository to its type";
/** A general project and a specialist save their work in the vault, so they get no clone (#703, #768). */
export function reposWarning(type: ProjectType): string {
  return `${projectTypeNoun(type)} has no clones, so Eva does not clone its repos`;
}
/** A web page of a branch, a folder or a file, such as `.../tree/main/app`, is no repository: git cannot clone it. */
export function repoLinkWarning(url: string): string {
  return `repos has ${url}, a link into a folder or a file, so Eva does not clone it`;
}

/** A GitHub or GitLab web path into a branch, a folder or a file: `owner/repo/tree/...` or `group/repo/-/blob/...`. */
const repoLinkPattern = /^https?:\/\/[^/]+\/(?:[^/]+\/){2,}(?:-\/)?(?:tree|blob)\//i;

/** The `repos` entries that git can clone. A link into a folder would only make a clone fail. */
export function cloneUrls(repos: readonly string[]): string[] {
  return repos.filter((url) => !repoLinkPattern.test(url));
}

/** The warning of a `result` value that is not one web address. */
const resultWarning = "result must be one http or https URL";
/**
 * The type syncs to every machine, but clones stay on one. A type that changed on another machine
 * leaves them in the project folder, where its chats would see them (#703).
 */
export function noClonesWarning(type: ProjectType): string {
  return `${projectTypeNoun(type)} has no clones, but this computer has some: delete them on the project page`;
}
/** Only the vault reaches the person's other machines, so a chat in a project folder elsewhere gets none (#703). */
export function outsideWarning(type: ProjectType): string {
  return `${projectTypeNoun(type)} must be in the vault's Projects folder, so it has no chat`;
}
export const frontMatterPattern = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

/** The type of a project with no `type` key: software when it lists repositories, else general (#768). */
export function defaultType(repos: readonly string[]): ProjectType {
  return repos.length > 0 ? "software" : "general";
}

export function parseFrontMatter(text: string): FrontMatterResult {
  const match = frontMatterPattern.exec(text);
  if (!match) return { frontMatter: null, warnings: ["no front matter"] };

  let raw: unknown;
  try {
    // A YAML date stays text, so `created` keeps the exact form that the person wrote.
    raw = parseYaml(match[1] ?? "", { schema: "failsafe" });
  } catch (error) {
    return { frontMatter: null, warnings: [`invalid YAML: ${(error as Error).message.split("\n")[0] ?? ""}`] };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { frontMatter: null, warnings: ["the front matter is not a set of keys"] };
  }

  const fields = raw as Record<string, unknown>;
  const warnings: string[] = [];
  const created = typeof fields["created"] === "string" ? fields["created"] : null;
  if (created === null) warnings.push("created is missing");

  let status: ProjectStatus | null = null;
  const old = oldStatusOf(fields["status"]);
  if (statuses.includes(fields["status"] as string)) status = fields["status"] as ProjectStatus;
  else if (old === null) warnings.push(`status must be ${statusListText}`);
  else status = old.status;
  const inUse = readInUse(fields["in-use"]);
  if (inUse === null) warnings.push("in-use must be true or false");

  const repos = readTextList(fields["repos"]);
  if (repos === null) warnings.push("repos must be a list of URLs");
  for (const url of repos ?? []) if (repoLinkPattern.test(url)) warnings.push(repoLinkWarning(url));
  const tags = readTextList(fields["tags"]);
  if (tags === null) warnings.push("tags must be a list");
  const aliases = readTextList(fields["aliases"]);
  if (aliases === null) warnings.push("aliases must be a list");
  const legacyId = typeof fields["legacy_id"] === "string" ? fields["legacy_id"] : null;
  const repoTypes = readTextMap(fields["repo_types"]);
  if (repoTypes === null) warnings.push(repoTypesWarning);
  // An older Eva keeps the key in `extra`, so a specialist there reads as a project with no repository.
  // A project with `repos` and no type stays software for good: a satellite that updates before the
  // hub migrates, an extra root that no migration reaches, or a file written by hand (#768).
  let type = defaultType(repos ?? []);
  if (projectTypes.includes(fields["type"] as ProjectType)) type = fields["type"] as ProjectType;
  else if (fields["type"] !== undefined) warnings.push("type must be general, software or specialist");

  const summary = typeof fields["summary"] === "string" ? oneLineSummary(fields["summary"]) : null;
  const pinned = typeof fields["pinned"] === "string" ? fields["pinned"] : null;
  const closed = typeof fields["closed"] === "string" ? fields["closed"] : null;
  const result = readResult(fields["result"]);
  if (result === undefined) warnings.push(resultWarning);
  const extra = Object.fromEntries(Object.entries(fields).filter(([key]) => !knownKeys.has(key)));
  return {
    frontMatter: {
      created,
      status,
      inUse: (inUse ?? false) || (old?.inUse ?? false),
      closed,
      repos: repos ?? [],
      tags: tags ?? [],
      aliases: aliases ?? [],
      legacyId,
      repoTypes: repoTypes ?? {},
      type,
      summary,
      pinned,
      result: result ?? null,
      extra,
    },
    warnings,
  };
}

/** How Eva reads a status of an older vault, or null for any other value (#859). */
export function oldStatusOf(value: unknown): { readonly status: ProjectStatus; readonly inUse: boolean } | null {
  return typeof value === "string" && Object.hasOwn(oldProjectStatuses, value)
    ? (oldProjectStatuses[value] ?? null)
    : null;
}

/**
 * The `result` URL: null for no value, undefined for a value that is not one http or https URL.
 * Only these schemes, so a link on the project page never runs a script.
 */
function readResult(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!/^https?:\/\/\S+$/i.test(text)) return undefined;
  try {
    new URL(text);
  } catch {
    return undefined;
  }
  return text;
}

/** The `in-use` flag: no key is false, and a value other than true or false is null. */
function readInUse(value: unknown): boolean | null {
  if (value === undefined) return false;
  const text = typeof value === "string" ? value.trim().toLowerCase() : null;
  if (text === "true") return true;
  if (text === "false" || text === "") return false;
  return null;
}

export interface DiscoveryOptions {
  readonly vaultPath: string;
  readonly extraRoots: readonly string[];
}

/** Every project of the vault's `Projects/` folder and of the extra roots. */
export function discoverProjects(options: DiscoveryOptions): Project[] {
  const vaultRoot = join(options.vaultPath, "Projects");
  const roots = [vaultRoot, ...options.extraRoots];
  const projects: Project[] = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const name of readNames(root)) {
      const project = readProject(join(root, name), name, root === vaultRoot ? `Projects/${name}` : null);
      if (project !== null) projects.push(project);
    }
  }
  return projects;
}

/** A root that Eva cannot read, such as a file or a folder without rights, holds no project (lesson 54). */
function readNames(root: string): string[] {
  try {
    return readdirSync(root);
  } catch {
    return [];
  }
}

export interface ProjectQuery {
  readonly text?: string;
  readonly status?: ProjectStatusFilter;
  readonly tag?: string;
}

/**
 * Reads the filter words of a free text search: `status:active`, `status:current`, `tag:work` and `#work`.
 * Telegram and the CLI send free text only, so the filters live in the text.
 */
export function parseProjectQuery(input: string): ProjectQuery {
  const words: string[] = [];
  let status: ProjectStatusFilter | undefined;
  let tag: string | undefined;
  for (const word of input.split(/\s+/).filter((candidate) => candidate.length > 0)) {
    const lower = word.toLowerCase();
    const tagWord = tagOf(word);
    if (lower === "status:any") status = undefined;
    else if (lower.startsWith("status:") && statusFilters.includes(lower.slice(7))) {
      status = lower.slice(7) as ProjectStatusFilter;
    } else if (tagWord !== null && tag === undefined) tag = tagWord;
    // A second tag word still searches: the words also match the tags.
    else words.push(tagWord ?? word);
  }
  return { text: words.join(" "), ...(status === undefined ? {} : { status }), ...(tag === undefined ? {} : { tag }) };
}

/** The tag of a `tag:work` or `#work` word, or null for any other word. */
function tagOf(word: string): string | null {
  if (word.toLowerCase().startsWith("tag:") && word.length > 4) return word.slice(4);
  if (word.startsWith("#") && word.length > 1) return word.slice(1);
  return null;
}

/** Projects that match every given filter, the most recently created first. */
export function searchProjects(projects: readonly Project[], query: ProjectQuery): Project[] {
  const words = (query.text ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  const tag = query.tag?.toLowerCase();
  return projects
    .filter((project) => {
      const tags = project.frontMatter.tags.map((candidate) => candidate.toLowerCase());
      // A person may know a project by another name, as a case or a person in the vault.
      const haystack =
        `${project.id} ${project.title} ${tags.join(" ")} ${project.frontMatter.aliases.join(" ")}`.toLowerCase();
      if (!words.every((word) => haystack.includes(word))) return false;
      if (query.status !== undefined && !matchesStatus(project.frontMatter, query.status)) return false;
      if (tag !== undefined && !tags.includes(tag)) return false;
      return true;
    })
    .sort((first, second) => second.id.localeCompare(first.id));
}

/** "Current" is the projects that the person works on or uses now (#690, #859). */
function matchesStatus(
  frontMatter: Pick<ProjectFrontMatter, "status" | "inUse">,
  filter: ProjectStatusFilter,
): boolean {
  if (filter === "current") return frontMatter.status === "active" || frontMatter.inUse;
  if (filter === "in-use") return frontMatter.inUse;
  return frontMatter.status === filter;
}

function readProject(path: string, name: string, vaultFolder: string | null): Project | null {
  const parsedId = parseProjectId(name);
  if (parsedId === null) return null;
  const agentsFile = join(path, "AGENTS.md");
  if (!isDirectory(path) || !existsSync(agentsFile)) return null;

  let text: string;
  try {
    // Windows Notepad can start the file with a byte order mark, which hides the front matter.
    text = readFileSync(agentsFile, "utf-8").replace(/^\uFEFF/, "");
  } catch {
    // One project file without rights must not hide every other project (lesson 54).
    return null;
  }
  const { frontMatter, warnings } = parseFrontMatter(text);
  if (frontMatter === null) return null;

  const allWarnings = [...warnings];
  if (frontMatter.created !== null && !createdMatchesId(frontMatter.created, name)) {
    allWarnings.push(`created ${frontMatter.created} does not match the folder name`);
  }
  const inFolder = !worksInClones(frontMatter.type);
  if (inFolder && frontMatter.repos.length > 0) allWarnings.push(reposWarning(frontMatter.type));
  if (inFolder && vaultFolder === null) allWarnings.push(outsideWarning(frontMatter.type));
  const clones = listClones(path).map((clone) => clone.name);
  if (inFolder && clones.length > 0) allWarnings.push(noClonesWarning(frontMatter.type));
  return {
    id: name,
    path,
    vaultFolder,
    parsedId,
    frontMatter,
    title: readTitle(text) ?? parsedId.slug,
    description: frontMatter.summary ?? readDescription(text),
    clones,
    warnings: allWarnings,
  };
}

/**
 * The title in `text`, the `AGENTS.md` of the folder `name`, by the same rules as `discoverProjects`.
 * Null for a folder that is not a project or has no title heading. The Files page shows it (issue 429).
 */
export function projectTitleOf(text: string, name: string): string | null {
  if (parseProjectId(name) === null) return null;
  const withoutBom = text.replace(/^\uFEFF/, "");
  return parseFrontMatter(withoutBom).frontMatter === null ? null : readTitle(withoutBom);
}

/**
 * `2025-03-02T10:15+01:00` matches `2025-03-02-1015-...`; `2019-03` matches `2019-03-...`. The folder
 * name holds only the wall clock, so the check drops the UTC offset. An old `created` has none.
 */
function createdMatchesId(created: string, folderName: string): boolean {
  const wallClock = created.replace(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?:Z|[+-]\d{2}:\d{2})$/i, "$1");
  const asIdPrefix = wallClock.replace("T", "-").replace(":", "");
  return folderName.startsWith(`${asIdPrefix}-`);
}

function readTitle(text: string): string | null {
  return titleHeading(text.replace(frontMatterPattern, ""))?.title ?? null;
}

/** A line that starts a block that is not a paragraph: a heading, quote, table, HTML, list, rule, fence or image. */
const blockStartPattern = /^(#|>|\||<|!\[|\[!\[|[*+-]\s|[-*_]{3,}|```|~~~|\d+[.)]\s)/;
const descriptionLimit = 300;

/**
 * The first paragraph after the title, in one plain line of at most 300 characters, or null.
 * Many project files start with a list, a quote, a table, a fence or badges for the agents,
 * and none of them reads as a description. Every project in each list sends it, so it stays short.
 */
function readDescription(text: string): string | null {
  const body = text.replace(frontMatterPattern, "");
  const heading = titleHeading(body);
  const rest = heading === null ? body : body.slice(heading.index + heading.length);
  const lines = rest.split("\n").map((line) => line.trim());
  const start = lines.findIndex((line) => line.length > 0);
  if (start === -1 || blockStartPattern.test(lines[start] ?? "")) return null;
  const end = lines.findIndex((line, index) => index > start && (line.length === 0 || blockStartPattern.test(line)));
  const plain = lines
    .slice(start, end === -1 ? undefined : end)
    .join(" ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "");
  return oneLineSummary(plain);
}

/**
 * The text in one line of at most 300 characters, or null when it is empty. Every summary in the
 * pinned block goes through it, so one long line cannot fill the block.
 */
export function oneLineSummary(text: string): string | null {
  const plain = text.replace(/\s+/g, " ").trim();
  if (plain.length === 0) return null;
  return plain.length <= descriptionLimit ? plain : `${plain.slice(0, descriptionLimit - 1).trimEnd()}…`;
}

export interface TitleHeading {
  /** Where the `# ` line starts in the body, and its length without the line break. */
  readonly index: number;
  readonly length: number;
  readonly title: string;
}

/** The first `# ` line of a body outside a code fence, where a `#` line is a comment, not a title. */
export function titleHeading(body: string): TitleHeading | null {
  // The marker that opened the current fence, such as "```". Markdown closes a fence only with
  // the same character, at least as many times; four spaces of indent make code, not a fence.
  let fence: string | null = null;
  let index = 0;
  for (const line of body.split("\n")) {
    const content = line.replace(/\r$/, "");
    // A backtick in the info string, such as "```js``` text", makes inline code, not a fence.
    const marker = /^ {0,3}(`{3,}(?!.*`)|~{3,})/.exec(content)?.[1];
    if (marker !== undefined && fence === null) fence = marker;
    else if (
      marker?.[0] === fence?.[0] &&
      (marker?.length ?? 0) >= (fence?.length ?? 0) &&
      /^ {0,3}[`~]+\s*$/.test(content)
    ) {
      fence = null;
    } else if (fence === null && content.startsWith("# ") && content.trim().length > 1) {
      return { index, length: content.length, title: content.slice(2).trim() };
    }
    index += line.length + 1;
  }
  return null;
}

function readTextList(value: unknown): string[] | null {
  if (value === undefined || value === null || value === "") return [];
  if (!Array.isArray(value)) return null;
  return value.every((item) => typeof item === "string") ? value : null;
}

/** A map of text keys to text values, or null when the value is another shape. */
function readTextMap(value: unknown): Record<string, string> | null {
  if (value === undefined || value === null || value === "") return {};
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  return entries.every((entry): entry is [string, string] => typeof entry[1] === "string")
    ? Object.fromEntries(entries)
    : null;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
