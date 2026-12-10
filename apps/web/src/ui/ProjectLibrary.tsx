import { FolderPlus, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { COPY } from "../content/en.js";
import type { ProjectRecord } from "../storage/idb.js";
import { Button } from "./Button.js";

export interface ProjectLibraryProps {
  projects: ProjectRecord[];
  activeProjectId: string | null;
  loading: boolean;
  error: string | null;
  onSelect: (projectId: string) => void;
  onCreate: (name: string) => Promise<void> | void;
  onRename: (projectId: string, newName: string) => Promise<void> | void;
  onDelete: (projectId: string) => Promise<void> | void;
}

/**
 * Project library list supporting create, open, rename, and confirmed delete,
 * with explicit empty, loading, and error states.
 */
export function ProjectLibrary({
  projects,
  activeProjectId,
  loading,
  error,
  onSelect,
  onCreate,
  onRename,
  onDelete,
}: ProjectLibraryProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeleteProject, setConfirmDeleteProject] = useState<ProjectRecord | null>(null);

  const handleCreate = () => {
    void onCreate(`Untitled Project ${projects.length + 1}`);
  };

  const startRename = (project: ProjectRecord) => {
    setRenamingId(project.projectId);
    setRenameValue(project.name);
  };

  const commitRename = async (projectId: string) => {
    const trimmed = renameValue.trim();
    if (trimmed.length > 0) {
      await onRename(projectId, trimmed);
    }
    setRenamingId(null);
  };

  return (
    <section aria-label="Projects" className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-medium text-ink-muted">Projects</h2>
        <Button
          variant="ghost"
          onClick={handleCreate}
          data-testid="library-new-project"
          aria-label={COPY.action.newProject}
        >
          <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>

      {loading && (
        <p className="text-xs text-ink-subtle" data-testid="library-loading">
          Loading projects…
        </p>
      )}

      {error && (
        <p role="alert" className="text-xs text-danger" data-testid="library-error">
          {error}
        </p>
      )}

      {!loading && !error && projects.length === 0 && (
        <p className="text-xs text-ink-subtle" data-testid="library-empty">
          {COPY.empty.projects}
        </p>
      )}

      <ul className="flex flex-col gap-1">
        {projects.map((project) => {
          const isActive = project.projectId === activeProjectId;
          const isRenaming = renamingId === project.projectId;
          return (
            <li
              key={project.projectId}
              className={`flex items-center justify-between gap-1 rounded px-2 py-1 text-xs ${
                isActive ? "bg-surface-3 text-ink" : "text-ink-muted hover:bg-surface-2"
              }`}
            >
              {isRenaming ? (
                <form
                  className="flex-1 flex items-center gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void commitRename(project.projectId);
                  }}
                >
                  <input
                    aria-label="Project name"
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => void commitRename(project.projectId)}
                    className="w-full rounded border border-hairline bg-surface-1 px-1.5 py-0.5 text-xs text-ink"
                  />
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelect(project.projectId)}
                  className="flex-1 text-left truncate cursor-pointer"
                  data-testid={`project-item-${project.projectId}`}
                >
                  {project.name}
                </button>
              )}

              <div className="flex items-center gap-0.5 shrink-0">
                <Button
                  variant="icon"
                  aria-label={`Rename ${project.name}`}
                  onClick={() => startRename(project)}
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                </Button>
                <Button
                  variant="icon"
                  aria-label={`Delete ${project.name}`}
                  onClick={() => setConfirmDeleteProject(project)}
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      {confirmDeleteProject && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={COPY.dlg.deleteProject.title.replace("{name}", confirmDeleteProject.name)}
          data-testid="delete-project-dialog"
          className="rounded-md border border-hairline bg-surface-2 p-3 flex flex-col gap-2 text-xs"
        >
          <p className="font-medium text-ink">
            {COPY.dlg.deleteProject.title.replace("{name}", confirmDeleteProject.name)}
          </p>
          <p className="text-ink-muted">{COPY.dlg.deleteProject.body}</p>
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmDeleteProject(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              data-testid="confirm-delete-project"
              onClick={() => {
                const target = confirmDeleteProject;
                setConfirmDeleteProject(null);
                void onDelete(target.projectId);
              }}
            >
              {COPY.dlg.deleteProject.confirm}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
