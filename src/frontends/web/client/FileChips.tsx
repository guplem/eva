/**
 * The files of a chat message: the files that the person sent, and the images that Eva sent (#1302).
 * An image shows small, and a tap shows it whole over the page. Another file shows its type and name.
 */
import { useState, type ReactElement } from "react";
import { downloadAddress } from "./api.ts";
import { DownloadWait, useDownload } from "./DownloadButton.tsx";
import { isPreviewedImage, type ChatFile } from "./conversation-parts.ts";
import { fileBadgeOf } from "./file-kinds.ts";
import { fileAddressOf } from "./file-paths.ts";
import { FullScreenFrame } from "./FullScreenFrame.tsx";
import { Icon } from "./icons.tsx";
import { closeImage, showImage, useShownImage } from "./image-viewer.ts";

export function FileChips({ files }: { readonly files: readonly ChatFile[] }): ReactElement | null {
  if (files.length === 0) return null;
  return (
    <ul className="file-chips" aria-label="Files">
      {files.map((file, index) => (
        <li key={`${String(index)}-${file.path ?? file.name}`}>
          <FileChip file={file} />
        </li>
      ))}
    </ul>
  );
}

function FileChip({ file }: { readonly file: ChatFile }): ReactElement {
  // An image that does not load, such as one that the weekly clean of the scratch folder removed, shows as a file.
  const [broken, setBroken] = useState(false);
  if (file.path !== null && isPreviewedImage(file) && !broken)
    return <ImageChip path={file.path} name={file.name} onBroken={() => setBroken(true)} />;
  const inside = (
    <>
      <FileIcon name={file.name} />
      <span className="download-name">{file.name}</span>
    </>
  );
  // The Files page shows the file and has its Download item.
  return file.path === null ? (
    <span className="file-chip">{inside}</span>
  ) : (
    <a className="file-chip" href={fileAddressOf(file.path)} aria-label={`Open ${file.name}`}>
      {inside}
    </a>
  );
}

/**
 * The image comes straight from the download route. The browser reads its bytes for an `<img>`
 * whatever their type, and a lazy image loads only near the view, so a long chat stays light.
 */
function ImageChip({
  path,
  name,
  onBroken,
}: {
  readonly path: string;
  readonly name: string;
  readonly onBroken: () => void;
}): ReactElement {
  return (
    <button type="button" className="file-thumb" aria-label={`Show ${name}`} onClick={() => showImage({ path, name })}>
      <img src={downloadAddress(path)} alt={name} loading="lazy" onError={onBroken} />
    </button>
  );
}

/** The one image of the page that shows whole. The app holds it, so a chat bubble that changes does not close it. */
export function ImageViewer(): ReactElement | null {
  const image = useShownImage();
  // A new key gives each image its own download state.
  return image === null ? null : (
    <ImageFullScreen key={image.path} path={image.path} name={image.name} onClose={closeImage} />
  );
}

function ImageFullScreen({
  path,
  name,
  onClose,
}: {
  readonly path: string;
  readonly name: string;
  readonly onClose: () => void;
}): ReactElement {
  const download = useDownload(path);
  return (
    <FullScreenFrame
      label={name}
      onClose={onClose}
      actions={
        <button
          type="button"
          className="icon-button widget-full-button"
          aria-label={`Download ${name}`}
          disabled={download.busy}
          onClick={() => void download.start()}
        >
          <Icon name="download" />
        </button>
      }
    >
      <div className="image-full">
        <img src={downloadAddress(path)} alt={name} />
        <div className="image-full-wait">
          <DownloadWait download={download} folder={false} />
        </div>
      </div>
    </FullScreenFrame>
  );
}

/** A file with a known short extension shows it on a small page, in the colour of its type. */
export function FileIcon({ name }: { readonly name: string }): ReactElement {
  const badge = fileBadgeOf(name);
  if (badge === null) return <Icon name="file" />;
  return (
    <span className={`files-badge type-${badge.tone}`} aria-hidden="true">
      {badge.label}
    </span>
  );
}
