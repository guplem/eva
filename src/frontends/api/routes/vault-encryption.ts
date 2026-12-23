import { z } from "zod";
import type { Eva } from "../../../core/eva.ts";
import { unlockHeader } from "../../../shared/vault-unlock.ts";
import { json } from "../json-response.ts";
import { downloadResponse } from "../file-response.ts";
import { vaultFilePathSchema } from "../shared-schemas.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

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
const newSecretFileSchema = z.object({ folder: z.string(), name: z.string().max(1_000) });

async function route({ request, url, eva, deviceToken }: RouteContext): Promise<Response | null> {
  if (url.pathname.startsWith("/api/vault/secrets") || url.pathname === "/api/files/encrypted")
    return secretsRoute(request, url, eva, deviceToken);
  return null;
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
    return noStore(await eva.files.plainHistoryOf(url.searchParams.get("path") ?? ""));
  // A file that the person encrypts from the Files page: it commits and pushes, so it needs no idle limit (#1108).
  if (method === "POST" && path === "/api/vault/secrets/encrypt-file")
    return noStore(await eva.files.encrypt(vaultFilePathSchema.parse(await request.json()).path));
  // It saves the vault too, and the public key encrypts, so it needs no unlock, as for Encrypt (#1481).
  if (method === "POST" && path === "/api/vault/secrets/new-file") {
    const { folder, name } = newSecretFileSchema.parse(await request.json());
    return Response.json(await eva.files.createSecret(folder, name), {
      status: 201,
      headers: { "cache-control": "no-store" },
    });
  }
  // Only an unlocked device decrypts: the token alone gets no key (#1109).
  if (method === "POST" && path === "/api/vault/secrets/decrypt-file")
    return noStore(await eva.files.decrypt(deviceToken, secret, vaultFilePathSchema.parse(await request.json()).path));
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

export const vaultEncryptionRoutes: RouteModule = { route };
