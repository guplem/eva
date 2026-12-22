/** The vault: its sync, its structure, its setup, its template parts and the facts about the person. */
import { z } from "zod";
import type { Eva } from "../../../core/eva.ts";
import { json } from "../json-response.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

const vaultCloneSchema = z.object({ repository: z.string().min(1).max(2_000) });
const vaultPushSchema = vaultCloneSchema;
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
const conflictPickSchema = z.object({ path: z.string().min(1), choice: z.enum(["mine", "theirs", "both"]) });
/** A step of a vault upgrade (#773). */
const vaultUpgradeSchema = z.object({ action: z.enum(["start", "finish", "drop", "undo"]) });
/** A template part is a path from the vault root, such as `.eva/settings/text-actions/Polish.md`. */
const templateChoiceSchema = z.object({ path: z.string().min(1).max(500), choice: z.enum(["new", "mine"]) });

async function route({ request, url, method, eva }: RouteContext): Promise<Response | null> {
  if (method === "POST" && url.pathname === "/api/vault/sync") return json(await eva.vault.syncNow());
  if (method === "GET" && url.pathname === "/api/vault/structure") {
    const structure = eva.vaultUpgrades.view();
    return structure === null ? json({ error: "No vault is configured." }, 409) : json(structure);
  }
  // The steps of a vault upgrade, which the `vault-upgrade` skill runs with `eva vault-upgrade` (#773).
  if (method === "POST" && url.pathname === "/api/vault/upgrade") {
    const { action } = vaultUpgradeSchema.parse(await request.json());
    return json({ text: await eva.vaultUpgrades.run(action) });
  }
  // The essential places that the vault lacks, and "Create them" (#1183). `eva vault-places create` runs the POST.
  if (url.pathname === "/api/vault/places") {
    if (method === "GET") return json({ missing: eva.vaultPlaces.missing() ?? [] });
    if (method === "POST") return json(await eva.vaultPlaces.create());
  }
  if (method === "GET" && url.pathname === "/api/vault/repositories") return json(await eva.setup.repositories());
  if (method === "POST" && url.pathname === "/api/vault/clone")
    return json(await eva.setup.cloneVault(vaultCloneSchema.parse(await request.json()).repository));
  if (method === "POST" && url.pathname === "/api/vault/create")
    return json(await eva.setup.createVault(newVaultSchema.parse(await request.json())));
  if (method === "POST" && url.pathname === "/api/vault/push")
    return json(await eva.setup.pushVault(vaultPushSchema.parse(await request.json()).repository));
  if (url.pathname === "/api/vault/conflicts") {
    if (method === "GET") return json(await eva.vault.conflicts());
    if (method === "POST") {
      const { path, choice } = conflictPickSchema.parse(await request.json());
      return json(await eva.vault.resolve(path, choice));
    }
  }
  if (method === "GET" && url.pathname === "/api/about-me") {
    const facts = await eva.facts.read();
    return facts === null ? json({ error: "No vault is configured." }, 409) : json(facts);
  }
  if (url.pathname === "/api/template-parts") return templatePartsRoute(request, method, eva);
  return null;
}

/** The vault's template parts, such as the text actions: their states, and the person's choice for one that differs. */
async function templatePartsRoute(request: Request, method: string, eva: Eva): Promise<Response> {
  if (method !== "GET" && method !== "POST") return json({ error: "Not found." }, 404);
  const listed = eva.templateParts.list();
  if (listed === null) return json({ error: "No vault is configured." }, 409);
  if (method === "GET") return json(listed);
  const { path, choice } = templateChoiceSchema.parse(await request.json());
  return json({ parts: eva.templateParts.choose(path, choice), canChoose: true });
}

/** A vault sync or pick waits for git's network steps. The routes of `vault-encryption.ts` are below this path too. */
function waitsLong(path: string): boolean {
  return path.startsWith("/api/vault/");
}

export const vaultRoutes: RouteModule = { route, waitsLong };
