/**
 * The files of a chat message: the files that the person sent, and the images that Eva sent (#1302).
 * An image shows small, and a tap shows it whole over the page. Another file shows its type and name.
 * The whole image can open in Files, so the person finds where the file lives (#1323).
 */
import { useEffect, useState, type ReactElement } from "react";
import { downloadAddress, thumbnailAddress } from "./api.ts";
import { goTo } from "./back-layers.ts";
import { DownloadButton, DownloadWait, useDownload } from "./DownloadButton.tsx";
import { isPreviewedImage, type ChatFile } from "./conversation-parts.ts";
import { FileIcon } from "./FileIcon.tsx";
import { fileAddressOf } from "./file-paths.ts";
import { FullScreenFrame } from "./FullScreenFrame.tsx";
import { Icon } from "./icons.tsx";
import { closeImage, showImage, useShownImage } from "./image-viewer.ts";

export function FileChips({
  files,
  download = false,
}: {
  readonly files: readonly ChatFile[];
  /** True for the files of Eva: a file that does not show as an image is a download button, as it was before #1302. */
  readonly download?: boolean;
}): ReactElement | null {
  if (files.length === 0) return null;
  return (
    <ul className="file-chips" aria-label="Files">
      {files.map((file, index) => (
        <li key={`${String(index)}-${file.path ?? file.name}`}>
          <FileChip file={file} download={download} />
        </li>
      ))}
    </ul>
  );
}

function FileChip({ file, download }: { readonly file: ChatFile; readonly download: boolean }): ReactElement {
  // An image that does not load, such as one that the weekly clean of the scratch folder removed, shows as a file.
  const [broken, setBroken] = useState(false);
  if (file.path !== null && isPreviewedImage(file) && !broken)
    return <ImageChip path={file.path} name={file.name} onBroken={() => setBroken(true)} />;
  if (download && file.path !== null) return <DownloadButton path={file.path} folder={false} label={file.name} />;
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
 * The preview loads a small copy of the image, and only a tap loads the whole file, so a phone
 * spends little data (#1345). A lazy image loads only near the view, so a long chat stays light.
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
      <img src={thumbnailAddress(path)} alt={name} loading="lazy" onError={onBroken} />
    </button>
  );
}

/** The one image of the page that shows whole. The app holds it, so a chat bubble that changes does not close it. */
export function ImageViewer(): ReactElement | null {
  const image = useShownImage();
  // A log out removes the host. The image must not open again at the next login.
  useEffect(() => closeImage, []);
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
        <>
          <button
            type="button"
            className="icon-button widget-full-button"
            aria-label={`Show ${name} in Files`}
            data-tooltip="Show in Files"
            onClick={() => {
              onClose();
              goTo(fileAddressOf(path));
            }}
          >
            <Icon name="folder" />
          </button>
          <button
            type="button"
            className="icon-button widget-full-button"
            aria-label={`Download ${name}`}
            disabled={download.busy}
            onClick={() => void download.start()}
          >
            <Icon name="download" />
          </button>
        </>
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
