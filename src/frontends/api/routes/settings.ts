/** The settings, the trust and the permissions, the secrets, and the person's rules for Eva and for chat names. */
import { z } from "zod";
import { defaultChatNameRules } from "../../../core/sessions/chat-namer.ts";
import type { Eva } from "../../../core/eva.ts";
import { pageSecretNames } from "../../../core/settings/live-settings.ts";
import { json } from "../json-response.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

const settingsPatchSchema = z.record(z.string(), z.unknown());
const secretSchema = z.object({ value: z.string() });
const trustAnswerSchema = z.object({ url: z.string().min(1).max(2_000) });
/** The rules go to a model with each first turn, so they stay short. */
const chatNameRulesSchema = z.object({ rules: z.string().max(4_000) });
/** Eva sends the rules with every Assistant turn, so a huge text would make each turn slow and costly. */
const assistantRulesSchema = z.object({ version: z.string().min(1).max(100), text: z.string().max(50_000) });
const restoreRulesSchema = z.object({ version: z.string().min(1).max(100), backup: z.boolean() });

async function route({ request, url, method, parts, eva }: RouteContext): Promise<Response | null> {
  if (method === "GET" && url.pathname === "/api/settings") return json(eva.settings.public());
  if (method === "GET" && url.pathname === "/api/settings/setup") return json(await eva.setup.state());
  if (method === "PUT" && url.pathname === "/api/settings") {
    return json(eva.settings.update(settingsPatchSchema.parse(await request.json())));
  }
  if (method === "GET" && url.pathname === "/api/trust") return json(eva.trust.overview());
  if (method === "GET" && url.pathname === "/api/permissions") return json(eva.settings.permissions());
  if (method === "DELETE" && url.pathname === "/api/trust/answers") {
    return json(eva.trust.forget(trustAnswerSchema.parse(await request.json()).url));
  }
  if (parts[0] === "api" && parts[1] === "secrets" && parts.length === 3) {
    const name = pageSecretNames.find((candidate) => candidate === parts[2]);
    if (name === undefined) return json({ error: "The page cannot change this secret." }, 404);
    if (method === "PUT")
      return json(await eva.settings.saveSecret(name, secretSchema.parse(await request.json()).value));
    if (method === "DELETE") return json(await eva.settings.saveSecret(name, null));
  }
  if (url.pathname === "/api/chat-names") return chatNamesRoute(request, method, eva);
  if (parts[0] === "api" && parts[1] === "assistant-rules" && parts.length <= 3) {
    return assistantRulesRoute(request, method, parts[2], eva);
  }
  return null;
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

export const settingsRoutes: RouteModule = { route };
