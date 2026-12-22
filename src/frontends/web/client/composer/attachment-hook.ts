/** The files that the person adds to a message. */
import { useRef, useState } from "react";
import { api } from "../api/api.ts";
import type { OfferedFile } from "./pending-files.ts";
import { useShowError } from "../ui/show-error.ts";

interface Attachment {
  readonly key: number;
  readonly name: string;
  /** The line for the agent, or null while the upload runs. */
  readonly note: string | null;
}

interface Attachments {
  readonly attachments: readonly Attachment[];
  /** Uploads each new file at once. A failed upload leaves the list and shows its error. An uploaded file goes in as it is. */
  readonly add: (picked: readonly OfferedFile[]) => void;
  readonly remove: (key: number) => void;
  readonly set: (attachments: readonly Attachment[]) => void;
}

export function useAttachments(sessionId: string | null): Attachments {
  const [attachments, setAttachments] = useState<readonly Attachment[]>([]);
  const nextKey = useRef(0);
  const showError = useShowError();

  const remove = (key: number): void => setAttachments((current) => current.filter((item) => item.key !== key));

  const add = (picked: readonly OfferedFile[]): void => {
    for (const file of picked) {
      const key = nextKey.current;
      nextKey.current += 1;
      if (!(file instanceof File)) {
        setAttachments((current) => [...current, { key, name: file.name, note: file.note }]);
        continue;
      }
      setAttachments((current) => [...current, { key, name: file.name, note: null }]);
      api.attachFile(file, sessionId).then(
        // A file that the person removed during its upload stays removed.
        ({ note }) => setAttachments((current) => current.map((item) => (item.key === key ? { ...item, note } : item))),
        (caught: unknown) => {
          remove(key);
          showError(caught);
        },
      );
    }
  };

  return { attachments, add, remove, set: setAttachments };
}
