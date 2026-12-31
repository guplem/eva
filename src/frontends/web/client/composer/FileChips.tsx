/**
 * The files of a chat message: the files that the person sent, and the images that Eva sent (#1302).
 * An image shows small, and a tap shows it whole over the page. Another file shows its type and name.
 * The whole image can open in Files, so the person finds where the file lives (#1323).
 * The arrow keys and two buttons move between the images of the message (#1356).
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import { downloadAddress, thumbnailAddress } from "../api/byte-requests.ts";
import { goTo } from "../ui/back-layers.ts";
import { DownloadButton, DownloadWait, useDownload } from "../files/DownloadButton.tsx";
import { isPreviewedImage, type ChatFile } from "../sessions/conversation-parts.ts";
import { FileIcon } from "../files/FileIcon.tsx";
import { fileAddressOf } from "../text/file-paths.ts";
import { FullScreenFrame } from "../ui/FullScreenFrame.tsx";
import { Icon } from "../ui/icons.tsx";
import {
  closeImage,
  imageStepOfKey,
  showImage,
  stepImage,
  useShownImage,
  type ShownImage,
} from "../files/image-viewer.ts";
import { openDialogSelector } from "../ui/exit-fade.ts";
import { isTextField } from "../ui/keyboard-watch.ts";

export function FileChips({
  files,
  download = false,
}: {
  readonly files: readonly ChatFile[];
  /** True for the files of Eva: a file that does not show as an image is a download button, as it was before #1302. */
  readonly download?: boolean;
}): ReactElement | null {
  // An image that does not load, such as one that the weekly clean of the scratch folder removed, shows as a file.
  // The viewer leaves it out, so a step never lands on an empty frame.
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  if (files.length === 0) return null;
  const showsImage = (file: ChatFile): file is ChatFile & { readonly path: string } =>
    file.path !== null && isPreviewedImage(file) && !broken.has(file.path);
  const images: ShownImage[] = files.filter(showsImage).map((file) => ({ path: file.path, name: file.name }));
  return (
    <ul className="file-chips" aria-label="Files">
      {files.map((file, index) => (
        <li key={`${String(index)}-${file.path ?? file.name}`}>
          {showsImage(file) ? (
            <ImageChip
              name={file.name}
              path={file.path}
              onShow={() =>
                showImage(
                  images,
                  images.findIndex((image) => image.path === file.path),
                )
              }
              onBroken={() => setBroken((paths) => new Set(paths).add(file.path))}
            />
          ) : (
            <FileChip file={file} download={download} />
          )}
        </li>
      ))}
    </ul>
  );
}

/** A file that does not show as an image. */
function FileChip({ file, download }: { readonly file: ChatFile; readonly download: boolean }): ReactElement {
  if (download && file.path !== null) return <DownloadButton path={file.path} folder={false} label={file.name} />;
  const inside = (
    <>
      <FileIcon name={file.name} path={file.path} />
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
  onShow,
  onBroken,
}: {
  readonly path: string;
  readonly name: string;
  readonly onShow: () => void;
  readonly onBroken: () => void;
}): ReactElement {
  return (
    <button type="button" className="file-thumb" aria-label={`Show ${name}`} onClick={onShow}>
      <img src={thumbnailAddress(path)} alt={name} loading="lazy" onError={onBroken} />
    </button>
  );
}

/** The one image of the page that shows whole. The app holds it, so a chat bubble that changes does not close it. */
export function ImageViewer(): ReactElement | null {
  const shown = useShownImage();
  // A log out removes the host. The image must not open again at the next login.
  useEffect(() => closeImage, []);
  // The frame stays while the person moves between images: a new frame would close and open its Back layer.
  return shown === null ? null : (
    <ImageFullScreen
      path={shown.image.path}
      name={shown.image.name}
      index={shown.index}
      count={shown.count}
      onClose={closeImage}
    />
  );
}

function ImageFullScreen({
  path,
  name,
  index,
  count,
  onClose,
}: {
  readonly path: string;
  readonly name: string;
  readonly index: number;
  readonly count: number;
  readonly onClose: () => void;
}): ReactElement {
  const download = useDownload(path);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const dialogs = document.querySelectorAll(openDialogSelector);
      const top = dialogs[dialogs.length - 1];
      const step = imageStepOfKey(event, {
        inTextField: isTextField(event.target instanceof Element ? event.target : null),
        onTop: top !== undefined && body.current !== null && top.contains(body.current),
      });
      if (step === null) return;
      event.preventDefault();
      stepImage(step);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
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
      <div ref={body} className="image-full">
        <img key={path} src={downloadAddress(path)} alt={name} />
        <div className="image-full-wait">
          <DownloadWait download={download} folder={false} />
        </div>
      </div>
      {count > 1 && (
        <>
          <button
            type="button"
            className="icon-button widget-full-button image-step previous"
            aria-label="Previous image"
            aria-keyshortcuts="ArrowLeft"
            aria-disabled={index === 0}
            onClick={() => stepImage(-1)}
          >
            <Icon name="back" />
          </button>
          <button
            type="button"
            className="icon-button widget-full-button image-step next"
            aria-label="Next image"
            aria-keyshortcuts="ArrowRight"
            aria-disabled={index === count - 1}
            onClick={() => stepImage(1)}
          >
            <Icon name="back" className="flip" />
          </button>
          <span className="image-step-count" aria-live="polite">
            {index + 1} of {count}
          </span>
        </>
      )}
    </FullScreenFrame>
  );
}
