import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { desktopApi } from '../../api/desktop_api';
import type { ProjectRecord } from '../../types';
import { useToast } from '../common/Toasts';
import EmptyState from '../projects/EmptyState';
import ProjectGrid from '../projects/ProjectGrid';
import DeleteConfirmModal from '../modals/DeleteConfirmModal';
import NewProjectModal from '../modals/NewProjectModal';
import TopBar from '../layout/TopBar';

interface ProjectsViewProps {
  onBrowseTemplates: () => void;
}

function sortProjects(projects: ProjectRecord[]): ProjectRecord[] {
  return [...projects].sort(
    (a, b) =>
      Number(b.is_favorite) - Number(a.is_favorite) ||
      String(b.last_accessed).localeCompare(String(a.last_accessed)),
  );
}

export default function ProjectsView({ onBrowseTemplates }: ProjectsViewProps) {
  const { push } = useToast();

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [showNewProject, setShowNewProject] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ProjectRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [favoriteBusyIds, setFavoriteBusyIds] = useState<ReadonlySet<string>>(new Set());

  const refresh = async () => {
    setRefreshing(true);
    try {
      const res = await desktopApi.getProjects();
      setProjects(sortProjects(res.projects));
      setLoadError(null);
    } catch (err: unknown) {
      push(err instanceof Error ? err.message : 'Failed to load projects.', 'error');
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    desktopApi
      .getProjects()
      .then((res) => {
        if (cancelled) return;
        setProjects(sortProjects(res.projects));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load projects.');
      })
      .finally(() => {
        if (!cancelled) setInitialLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) =>
      [p.name, p.description ?? '', p.path, p.template_used]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [projects, search]);

  const handleToggleFavorite = async (project: ProjectRecord) => {
    setFavoriteBusyIds((prev) => new Set(prev).add(project.project_id));
    try {
      await desktopApi.updateProject(project.project_id, {
        is_favorite: !project.is_favorite,
      });
      setProjects((prev) =>
        sortProjects(
          prev.map((p) =>
            p.project_id === project.project_id ? { ...p, is_favorite: !project.is_favorite } : p,
          ),
        ),
      );
    } catch (err: unknown) {
      push(err instanceof Error ? err.message : 'Could not update favorite.', 'error');
    } finally {
      setFavoriteBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(project.project_id);
        return next;
      });
    }
  };

  const handleOpen = (project: ProjectRecord) => {
    desktopApi
      .touchProject(project.project_id)
      .then(() => {
        setProjects((prev) =>
          sortProjects(
            prev.map((p) =>
              p.project_id === project.project_id
                ? { ...p, last_accessed: new Date().toISOString() }
                : p,
            ),
          ),
        );
      })
      .catch(() => {
        /* touch is best-effort */
      });
    console.log(`[age-ui] Open requested for "${project.name}" at ${project.path}`);
    push('Editor launch wiring arrives in a later module.', 'info');
  };

  const handleReveal = async (project: ProjectRecord) => {
    try {
      await desktopApi.revealProject(project.project_id);
      push('Revealed in file explorer.', 'success');
    } catch (err: unknown) {
      push(err instanceof Error ? err.message : 'Could not reveal the folder.', 'error');
    }
  };

  const handleImport = () => {
    console.log('[age-ui] Import existing project: not wired yet');
    push('Project import arrives in a later module.', 'info');
  };

  const handleConfirmDelete = async (deleteFiles: boolean) => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await desktopApi.deleteProject(deleteTarget.project_id, { deleteFiles });
      setProjects((prev) => prev.filter((p) => p.project_id !== deleteTarget.project_id));
      setDeleteTarget(null);
      push(
        deleteFiles
          ? `Deleted "${deleteTarget.name}" and moved its folder to the Recycle Bin.`
          : `Removed "${deleteTarget.name}" from the launcher.`,
        'success',
      );
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete the project.');
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar
        search={search}
        onSearchChange={setSearch}
        onNewProject={() => setShowNewProject(true)}
        onImport={handleImport}
        onRefresh={() => void refresh()}
        refreshing={refreshing}
      />

      <div className="flex-1 overflow-y-auto p-6">
        {initialLoading ? (
          <div className="flex h-64 items-center justify-center text-muted">
            <Loader2 className="mr-3 h-6 w-6 animate-spin" />
            <span className="text-sm">Loading projects...</span>
          </div>
        ) : loadError ? (
          <div className="mx-auto flex max-w-md flex-col items-center rounded-xl border border-red-500/40 bg-red-500/10 px-6 py-10 text-center">
            <AlertTriangle className="mb-3 h-8 w-8 text-red-400" />
            <h3 className="text-sm font-semibold text-white">Could not reach the backend</h3>
            <p className="mt-1 text-sm leading-relaxed text-red-300/90">{loadError}</p>
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={refreshing}
              className="mt-5 inline-flex h-9 items-center gap-2 rounded-lg border border-borderc px-4 text-sm font-medium text-text transition-colors hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {refreshing && <Loader2 className="h-4 w-4 animate-spin" />}
              Retry
            </button>
          </div>
        ) : projects.length === 0 ? (
          <EmptyState
            variant="empty"
            onCreateProject={() => setShowNewProject(true)}
            onBrowseTemplates={onBrowseTemplates}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            variant="no-results"
            query={search}
            onCreateProject={() => setShowNewProject(true)}
            onClearSearch={() => setSearch('')}
          />
        ) : (
          <ProjectGrid
            projects={filtered}
            favoriteBusyIds={favoriteBusyIds}
            onToggleFavorite={(p) => void handleToggleFavorite(p)}
            onOpen={handleOpen}
            onReveal={(p) => void handleReveal(p)}
            onDelete={(p) => {
              setDeleteError(null);
              setDeleteTarget(p);
            }}
          />
        )}
      </div>

      {showNewProject && (
        <NewProjectModal
          onClose={() => setShowNewProject(false)}
          onCreated={(project) => {
            setProjects((prev) => sortProjects([project, ...prev]));
            push(`Project "${project.name}" created successfully.`, 'success');
          }}
        />
      )}

      {deleteTarget && (
        <DeleteConfirmModal
          project={deleteTarget}
          busy={deleteBusy}
          error={deleteError}
          onConfirm={(deleteFiles) => void handleConfirmDelete(deleteFiles)}
          onClose={() => {
            if (!deleteBusy) setDeleteTarget(null);
          }}
        />
      )}
    </div>
  );
}
