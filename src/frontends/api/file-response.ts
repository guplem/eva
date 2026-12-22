/** The answers that carry a vault file: as a download, or shown in a tab of its own. */
import type { VaultDownload } from "../../core/files/file-download.ts";
import { textOf } from "../../core/files/file-browser.ts";
import { vaultFilePolicy } from "../../core/pages/page-policy.ts";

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

/**
 * A saved file, never a shown page: a vault HTML file must not run as Eva's page. The plain name
 * is for an old browser, so a quote or an accent there turns into `_`.
 */
export function downloadResponse(download: VaultDownload): Response {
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
export function viewResponse(download: VaultDownload): Response {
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
