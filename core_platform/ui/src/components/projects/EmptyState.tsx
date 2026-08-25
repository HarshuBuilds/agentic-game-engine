import { FolderOpen, Hexagon, Plus, SearchX, Sparkles } from 'lucide-react';

interface EmptyStateProps {
  variant: 'empty' | 'no-results';
  query?: string;
  onCreateProject: () => void;
  onClearSearch?: () => void;
  onBrowseTemplates?: () => void;
}

export default function EmptyState({
  variant,
  query,
  onCreateProject,
  onClearSearch,
  onBrowseTemplates,
}: EmptyStateProps) {
  if (variant === 'no-results') {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-borderc bg-surface/40 px-6 py-16 text-center">
        <div className="relative mb-5">
          <div className="absolute -inset-3 rounded-full bg-primary/10 blur-lg" />
          <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-borderc bg-surface">
            <SearchX className="h-7 w-7 text-muted" />
          </div>
        </div>
        <h3 className="text-base font-semibold text-white">No matching projects</h3>
        <p className="mt-1 max-w-sm text-sm text-muted">
          Nothing matches &ldquo;{query}&rdquo;. Try a different search term or clear the filter.
        </p>
        <button
          type="button"
          onClick={onClearSearch}
          className="mt-5 inline-flex h-9 items-center rounded-lg border border-borderc px-4 text-sm font-medium text-text transition-colors hover:border-primary/50 hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
        >
          Clear search
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-borderc bg-surface/40 px-6 py-20 text-center">
      {/* Illustration-ish icon composition */}
      <div className="relative mb-6 h-24 w-28">
        <Hexagon
          className="absolute left-1 top-3 h-12 w-12 text-accent/25"
          strokeWidth={1.2}
        />
        <FolderOpen
          className="absolute right-2 top-8 h-10 w-10 text-primary/30"
          strokeWidth={1.2}
        />
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-borderc bg-surface shadow-xl shadow-black/40">
            <Sparkles className="h-7 w-7 text-accent" />
          </div>
        </div>
      </div>

      <h2 className="text-lg font-semibold text-white">Welcome to Agentic Engine</h2>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
        Create your first project from a template and start building AI-driven game experiences.
        Your projects will appear here.
      </p>

      <div className="mt-6 flex items-center gap-3">
        <button
          type="button"
          onClick={onCreateProject}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-primary to-accent px-4 text-sm font-semibold text-white shadow-md shadow-primary/25 transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
        >
          <Plus className="h-4 w-4" strokeWidth={2.5} />
          New Project
        </button>
        {onBrowseTemplates && (
          <button
            type="button"
            onClick={onBrowseTemplates}
            className="inline-flex h-9 items-center rounded-lg border border-borderc px-4 text-sm font-medium text-text transition-colors hover:border-primary/50 hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
          >
            Browse Templates
          </button>
        )}
      </div>
    </div>
  );
}
