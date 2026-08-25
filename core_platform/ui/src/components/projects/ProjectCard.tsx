import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, FolderOpen, MoreVertical, Play, Star, Trash2 } from 'lucide-react';
import type { ProjectRecord } from '../../types';

interface ProjectCardProps {
  project: ProjectRecord;
  favoriteBusy: boolean;
  onToggleFavorite: (project: ProjectRecord) => void;
  onOpen: (project: ProjectRecord) => void;
  onReveal: (project: ProjectRecord) => void;
  onDelete: (project: ProjectRecord) => void;
}

function nameHue(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 360;
}

function monogram(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function formatLastAccessed(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function ProjectCard({
  project,
  favoriteBusy,
  onToggleFavorite,
  onOpen,
  onReveal,
  onDelete,
}: ProjectCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const hue = nameHue(project.name);

  return (
    <article
      className={`group relative flex flex-col rounded-xl border bg-surface transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg hover:shadow-black/30 ${
        project.is_missing ? 'border-amber-500/30' : 'border-borderc'
      }`}
    >
      {/* Thumbnail area */}
      <div
        className="relative h-28 rounded-t-xl"
        style={{
          backgroundImage: `linear-gradient(135deg, hsl(${hue} 42% 20%), hsl(${(hue + 45) % 360} 52% 32%))`,
        }}
      >
        <div
          className="absolute inset-0 rounded-t-xl opacity-40"
          style={{
            backgroundImage:
              'radial-gradient(circle at 78% 18%, rgba(255,255,255,0.16), transparent 46%)',
          }}
        />
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="select-none font-display text-3xl font-bold tracking-widest text-white/85">
            {monogram(project.name)}
          </span>
        </div>

        <div className="absolute left-2.5 top-2.5">
          <span className="rounded-md border border-white/15 bg-black/40 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-white/90 backdrop-blur-sm">
            {project.template_used || 'custom'}
          </span>
        </div>

        {project.is_missing && (
          <div className="absolute bottom-2.5 left-2.5">
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/40 bg-amber-950/70 px-2 py-0.5 text-[10px] font-medium text-amber-300 backdrop-blur-sm">
              <AlertTriangle className="h-3 w-3" />
              Folder missing
            </span>
          </div>
        )}

        <button
          type="button"
          onClick={() => onToggleFavorite(project)}
          disabled={favoriteBusy}
          title={project.is_favorite ? 'Remove from favorites' : 'Add to favorites'}
          aria-label={project.is_favorite ? 'Remove from favorites' : 'Add to favorites'}
          className="absolute right-2.5 top-2.5 inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-black/40 backdrop-blur-sm transition-colors hover:bg-black/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Star
            className={`h-3.5 w-3.5 transition-colors ${
              project.is_favorite
                ? 'fill-amber-400 text-amber-400'
                : 'text-white/70 hover:text-amber-300'
            }`}
          />
        </button>
      </div>

      {/* Body */}
      <div className="flex flex-1 flex-col gap-2 p-4">
        <h3 className="truncate text-sm font-semibold text-white" title={project.name}>
          {project.name}
        </h3>

        <p className="truncate text-xs text-muted" title={project.path}>
          {project.path}
        </p>

        <div className="mt-auto flex items-center justify-between pt-2">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center rounded-full border border-borderc bg-bg px-2 py-0.5 text-[10px] font-medium text-muted">
              Godot {project.engine_version}
            </span>
          </div>
          <span className="text-[11px] text-muted">{formatLastAccessed(project.last_accessed)}</span>
        </div>
      </div>

      {/* Kebab menu */}
      <div ref={menuRef} className="absolute right-3 top-[7.25rem]">
        <button
          type="button"
          onClick={() => setMenuOpen((open) => !open)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={`Actions for ${project.name}`}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-borderc bg-surface text-muted opacity-0 transition-all hover:bg-white/5 hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:opacity-100 group-hover:opacity-100"
        >
          <MoreVertical className="h-4 w-4" />
        </button>

        {menuOpen && (
          <div
            role="menu"
            className="absolute right-0 top-9 z-30 w-48 overflow-hidden rounded-lg border border-borderc bg-surface py-1 shadow-xl shadow-black/50"
          >
            <button
              type="button"
              role="menuitem"
              disabled={project.is_missing}
              onClick={() => {
                setMenuOpen(false);
                onOpen(project);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-text transition-colors hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Play className="h-4 w-4 text-accent" />
              Open
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={project.is_missing}
              onClick={() => {
                setMenuOpen(false);
                onReveal(project);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-text transition-colors hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FolderOpen className="h-4 w-4 text-accent" />
              Show in Explorer
            </button>
            <div className="my-1 border-t border-borderc" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onDelete(project);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-red-400 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-4 w-4" />
              Delete
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
