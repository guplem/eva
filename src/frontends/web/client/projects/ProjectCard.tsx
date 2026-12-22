import type { ReactElement } from "react";
import type { Project } from "../api/api.ts";
import { ChatStatePill } from "../sessions/ChatHeader.tsx";
import { useContextMenu } from "../ui/Menu.tsx";
import { ProjectPills } from "./ProjectPage.tsx";
import { countOf, projectSummary } from "./project-format.ts";
import { projectAddressOf } from "../app/navigation.ts";
import { tabLinkProps } from "../ui/new-tab.ts";
import { worksInClones } from "../../../../shared/project-types.ts";

/** A project in the list. Its context menu opens the project's pages at once. */
export function ProjectCard({
  project,
  chatCount,
  unread,
  isOpen,
  onOpen,
  onNewClone,
}: {
  readonly project: Project;
  readonly chatCount: number;
  readonly unread: boolean;
  readonly isOpen: boolean;
  readonly onOpen: (kind: "project" | "details" | "setup") => void;
  readonly onNewClone: () => void;
}): ReactElement {
  const { props, menu } = useContextMenu(
    [
      { label: "Open", icon: "briefcase", onChoose: () => onOpen("project") },
      { label: "Details", icon: "pen", onChoose: () => onOpen("details") },
      // A general project and a specialist have no repository and no clone (#703, #768).
      ...(!worksInClones(project.frontMatter.type)
        ? []
        : [
            { label: "Repository setup", icon: "gear" as const, onChoose: () => onOpen("setup") },
            { label: "New clone", icon: "plus" as const, onChoose: onNewClone },
          ]),
    ],
    `Actions of “${project.title}”`,
  );
  return (
    <>
      <button
        className="project-card"
        aria-current={isOpen}
        {...tabLinkProps(projectAddressOf({ kind: "project", projectId: project.id }), () => onOpen("project"))}
        {...props}
      >
        <span className="card-row">
          <b>{project.title}</b>
          <ProjectPills frontMatter={project.frontMatter} />
        </span>
        <span className="card-row muted">
          <span>{projectSummary(project.clones.length, chatCount, project.frontMatter.type)}</span>
          {unread && <ChatStatePill state="unread" />}
          {project.warnings.length > 0 && (
            <span className="pill warn">{countOf(project.warnings.length, "warning")}</span>
          )}
        </span>
        {project.frontMatter.tags.length > 0 && (
          <span className="tags">
            {project.frontMatter.tags.map((candidate) => (
              <span key={candidate} className="tag">
                #{candidate}
              </span>
            ))}
          </span>
        )}
      </button>
      {menu}
    </>
  );
}
