import { useEffect, useState } from 'react';
import { FolderMinus, HardDrive, Loader2, X } from 'lucide-react';
import type { ProjectRecord } from '../../types';

interface DeleteConfirmModalProps {
  project: ProjectRecord;
  busy: boolean;
  error: string | null;
  onConfirm: (deleteFiles: boolean) => void;
  onClose: () => void;
}

type Choice = 'list' | 'disk';

const OPTIONS: Array<{ id: Choice; icon: typeof HardDrive; title: string; desc: string }> = [
  {
    id: 'list',
    icon: FolderMinus,
    title: 'Remove from list only',
    desc: 'The launcher forgets this project. Files on disk are left untouched.',
  },
  {
    id: 'disk',
    icon: HardDrive,
    title: 'Move folder to Recycle Bin',
    desc: 'Also sends the project folder to the Recycle Bin. This cannot be undone from the launcher.',
  },
];

export default function DeleteConfirmModal({
  project,
  busy,
  error,
  onConfirm,
  onClose,
}: DeleteConfirmModalProps) {
  const [choice, setChoice] = useState<Choice>('list');

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [busy, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-project-title"
        className="w-full max-w-md overflow-hidden rounded-xl border border-borderc bg-surface shadow-2xl shadow-black/60"
      >
        <div className="flex items-center justify-between border-b border-borderc px-5 py-4">
          <h2 id="delete-project-title" className="text-base font-semibold text-white">
            Delete Project
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close dialog"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-white/5 hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          <p className="text-sm leading-relaxed text-muted">
            How would you like to remove{' '}
            <span className="font-semibold text-text">&ldquo;{project.name}&rdquo;</span>?
          </p>

          <div role="radiogroup" aria-label="Deletion method" className="flex flex-col gap-2">
            {OPTIONS.map((option) => {
              const Icon = option.icon;
              const selected = choice === option.id;
              const isDisk = option.id === 'disk';
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setChoice(option.id)}
                  disabled={busy}
                  className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed ${
                    selected
                      ? isDisk
                        ? 'border-red-500/60 bg-red-500/10'
                        : 'border-accent bg-accent/10'
                      : 'border-borderc hover:border-primary/50'
                  }`}
                >
                  <span
                    aria-hidden
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                      selected ? 'border-accent' : 'border-muted'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full transition-colors ${
                        selected ? 'bg-accent' : 'bg-transparent'
                      }`}
                    />
                  </span>
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${isDisk ? 'text-red-400' : 'text-accent'}`} />
                  <span>
                    <span className="block text-sm font-medium text-text">{option.title}</span>
                    <span className="mt-0.5 block text-xs leading-snug text-muted">{option.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {project.is_missing && (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-300">
              The project folder could not be found on disk, so file deletion will be skipped.
            </p>
          )}

          <p
            className="truncate rounded-lg border border-borderc bg-bg px-3 py-2 font-mono text-xs text-muted"
            title={project.path}
          >
            {project.path}
          </p>

          {error && (
            <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
              {error}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-borderc px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="inline-flex h-9 items-center rounded-lg border border-borderc px-4 text-sm font-medium text-text transition-colors hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(choice === 'disk')}
            disabled={busy}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white shadow-md shadow-red-900/40 transition-all hover:bg-red-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500/70 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {busy ? 'Deleting...' : choice === 'disk' ? 'Move to Recycle Bin' : 'Remove from List'}
          </button>
        </div>
      </div>
    </div>
  );
}
