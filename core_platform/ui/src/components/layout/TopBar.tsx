import { Import, Plus, RefreshCw, Search } from 'lucide-react';

interface TopBarProps {
  search: string;
  onSearchChange: (value: string) => void;
  onNewProject: () => void;
  onImport: () => void;
  onRefresh: () => void;
  refreshing: boolean;
}

export default function TopBar({
  search,
  onSearchChange,
  onNewProject,
  onImport,
  onRefresh,
  refreshing,
}: TopBarProps) {
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-borderc px-6 py-4">
      <div className="relative w-full max-w-md min-w-[200px]">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          type="search"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search projects..."
          aria-label="Search projects"
          className="input-base pl-9"
        />
      </div>

      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          onClick={onImport}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-borderc px-3 text-sm font-medium text-text transition-colors hover:border-primary/50 hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
        >
          <Import className="h-4 w-4" />
          Import
        </button>

        <button
          type="button"
          onClick={onNewProject}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-primary to-accent px-3.5 text-sm font-semibold text-white shadow-md shadow-primary/25 transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
        >
          <Plus className="h-4 w-4" strokeWidth={2.5} />
          New Project
        </button>

        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          title="Refresh projects"
          aria-label="Refresh projects"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-borderc text-muted transition-colors hover:bg-white/5 hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>
    </header>
  );
}
