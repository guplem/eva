import { z } from "zod";
import { json } from "../json-response.ts";
import { downloadResponse, viewResponse } from "../file-response.ts";
import { projectFileSchema, vaultFilePathSchema } from "../shared-schemas.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

/** Above the 20 MB that Telegram lets Eva download, so the web chat takes at least what Telegram takes. */
const maxReceivedFileBytes = 25 * 1024 * 1024;
const vaultFileSchema = projectFileSchema.extend({ path: z.string() });
const favoriteSchema = z.object({ path: z.string(), favorite: z.boolean() });
/** The limit keeps one request from making the core stat without end. The page splits a longer list (`maxPathsPerAsk`). */
const existingFilesSchema = z.object({ paths: z.array(z.string()).max(500) });
const vaultRenameSchema = z.object({ path: z.string(), name: z.string().max(1_000) });
const vaultNewEntrySchema = z.object({
  folder: z.string(),
  name: z.string().max(1_000),
  kind: z.enum(["file", "folder"]),
});

async function route({ request, url, method, parts, eva }: RouteContext): Promise<Response | null> {
  if (method === "POST" && url.pathname === "/api/files/received") {
    // The body is the file as it is, like a voice note: no multipart form to parse.
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > maxReceivedFileBytes) return json({ error: "Eva takes files up to 25 MB only." }, 413);
    return json(eva.files.receive(url.searchParams.get("name") ?? "file", bytes, url.searchParams.get("session")), 201);
  }
  if (method === "GET" && url.pathname === "/api/files")
    return json(eva.files.browse(url.searchParams.get("path") ?? ""));
  if (method === "GET" && url.pathname === "/api/files/search")
    return json(
      eva.files.search(
        url.searchParams.get("query") ?? "",
        url.searchParams.get("contents") === "true",
        url.searchParams.get("shareable") === "true",
      ),
    );
  if (method === "GET" && url.pathname === "/api/files/backlinks")
    return json(eva.files.backlinks(url.searchParams.get("path") ?? ""));
  if (method === "POST" && url.pathname === "/api/files/existing") {
    const { paths } = existingFilesSchema.parse(await request.json());
    return json({ existing: eva.files.existing(paths) });
  }
  // A vault file as the browser shows it, for "Open in a new tab" on the Files page (#1371).
  if (method === "GET" && parts[0] === "vault")
    return viewResponse(eva.files.view(parts.slice(1).map(decodeURIComponent).join("/")), request.headers.get("range"));
  if (method === "GET" && url.pathname === "/api/files/download")
    return downloadResponse(eva.files.download(url.searchParams.get("path") ?? ""));
  if (method === "GET" && url.pathname === "/api/files/thumbnail") {
    const response = downloadResponse(await eva.files.thumbnail(url.searchParams.get("path") ?? ""));
    // A chat that opens again shows its previews with no new download. A changed image shows within an hour.
    response.headers.set("cache-control", "private, max-age=3600");
    return response;
  }
  if (method === "PUT" && url.pathname === "/api/files") {
    const { path, version, text } = vaultFileSchema.parse(await request.json());
    return json(eva.files.save(path, version, text));
  }
  if (method === "GET" && url.pathname === "/api/files/favorites") return json(eva.files.favorites());
  if (method === "PUT" && url.pathname === "/api/files/favorites") {
    const { path, favorite } = favoriteSchema.parse(await request.json());
    return json(eva.files.setFavorite(path, favorite));
  }
  if (method === "POST" && url.pathname === "/api/files/rename") {
    const { path, name } = vaultRenameSchema.parse(await request.json());
    return json(eva.files.rename(path, name));
  }
  if (method === "POST" && url.pathname === "/api/files/new") {
    const { folder, name, kind } = vaultNewEntrySchema.parse(await request.json());
    return json(eva.files.create(folder, name, kind), 201);
  }
  if (method === "POST" && url.pathname === "/api/files/delete")
    return json(eva.files.delete(vaultFilePathSchema.parse(await request.json()).path));
  if (method === "POST" && url.pathname === "/api/files/duplicate")
    return json(eva.files.duplicate(vaultFilePathSchema.parse(await request.json()).path), 201);
  return null;
}

export const fileRoutes: RouteModule = { route };
