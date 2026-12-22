import { z } from "zod";
import { modelAliases } from "../../../shared/engine-port.ts";
import { menuTextLength } from "../../../core/composer-menu/composer-menu.ts";
import type { Eva } from "../../../core/eva.ts";
import { EvaError } from "../../../shared/errors.ts";
import { json } from "../json-response.ts";
import { engineSchema } from "../shared-schemas.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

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

async function route({ request, method, parts, eva }: RouteContext): Promise<Response | null> {
  if (parts[0] === "api" && parts[1] === "composer-menu" && parts.length <= 4) {
    return composerMenuRoute(request, method, parts.slice(2).join("/"), eva);
  }
  return null;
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

export const composerMenuRoutes: RouteModule = { route };
