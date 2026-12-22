/** The page that Projects shows in its main column, and its address. */
import type { CloneDetails, Project } from "../api/api.ts";
import type { ProjectRoute } from "../app/navigation.ts";

/** What the main column shows. No page means the list is the page on a phone. */
export type Page =
  | { readonly kind: "project" | "details" | "setup"; readonly project: Project }
  | {
      readonly kind: "chat";
      readonly project: Project;
      /** Null for a chat of a specialist, which works in its project folder (#703). */
      readonly clone: CloneDetails | null;
      readonly chatId: string;
    };

export function routeOfPage(page: Page | null): ProjectRoute {
  if (page === null) return { kind: "list" };
  if (page.kind === "chat") return { kind: "chat", projectId: page.project.id, chatId: page.chatId };
  return { kind: page.kind, projectId: page.project.id };
}

/** The clones that the page read, with their project. */
export interface LoadedClones {
  readonly projectId: string;
  readonly clones: CloneDetails[];
  /** True when the read failed: the project may have clones that the page cannot show. */
  readonly failed?: boolean;
}
