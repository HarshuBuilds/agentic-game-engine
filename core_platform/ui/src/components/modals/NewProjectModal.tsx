import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, FolderTree, Loader2, X } from 'lucide-react';
import { desktopApi } from '../../api/desktop_api';
import type { ProjectRecord, TemplateInfo } from '../../types';

interface NewProjectModalProps {
  initialTemplateId?: string;
  onClose: () => void;
  onCreated: (project: ProjectRecord) => void;
}

const ENGINE_VERSIONS = ['4.3', '4.2'];

export default function NewProjectModal({
  initialTemplateId,
  onClose,
  onCreated,
}: NewProjectModalProps) {
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [templateId, setTemplateId] = useState(initialTemplateId ?? '');
  const [engineVersion, setEngineVersion] = useState('4.3');
  const [description, setDescription] = useState('');

  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingTemplates(true);
    desktopApi
      .listTemplates()
      .then((res) => {
        if (cancelled) return;
        setTemplates(res.templates);
        setTemplateId((current) => {
          if (current) return current;
          return res.templates[0]?.template_id ?? '';
        });
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? `Failed to load templates: ${err.message}`
            : 'Failed to load templates.',
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingTemplates(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    nameInputRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleBrowse = async () => {
    try {
      const res = await desktopApi.browseFolder();
      if (res.path) setLocation(res.path);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not open the folder picker.');
    }
  };

  const handleSubmit = async () => {
    setError(null);
    if (!name.trim()) {
      setError('Please enter a project name.');
      return;
    }
    if (!location.trim()) {
      setError('Please choose a project location.');
      return;
    }
    if (!templateId) {
      setError('Please select a project template.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await desktopApi.createProject({
        name: name.trim(),
        path: location.trim(),
        templateId,
        description: description.trim() || undefined,
        engineVersion,
      });
      onCreated(res.project);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create the project.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-project-title"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-borderc bg-surface shadow-2xl shadow-black/60"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-borderc px-6 py-4">
          <div>
            <h2 id="new-project-title" className="text-base font-semibold text-white">
              New Project
            </h2>
            <p className="text-xs text-muted">Pick a template and configure your workspace.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-white/5 hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
              <X className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <section aria-label="Template selection">
            <label className="mb-2 block text-xs font-semibold uppercase tracking-wide text-muted">
              Template
            </label>
            {loadingTemplates ? (
              <div className="flex h-28 items-center justify-center rounded-lg border border-borderc bg-bg/50 text-sm text-muted">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Loading templates...
              </div>
            ) : templates.length === 0 ? (
              <div className="rounded-lg border border-borderc bg-bg/50 px-3 py-6 text-center text-sm text-muted">
                No templates available from the backend.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {templates.map((template) => {
                  const selected = template.template_id === templateId;
                  return (
                    <button
                      key={template.template_id}
                      type="button"
                      onClick={() => setTemplateId(template.template_id)}
                      title={template.description}
                      aria-pressed={selected}
                      className={`relative flex min-h-[84px] flex-col items-start gap-1 rounded-lg border p-3 text-left transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 ${
                        selected
                          ? 'border-accent bg-accent/10 ring-1 ring-accent'
                          : 'border-borderc bg-bg/50 hover:border-primary/50 hover:bg-white/5'
                      }`}
                    >
                      <span className="text-sm font-semibold text-white">{template.name}</span>
                      <span className="line-clamp-2 text-[11px] leading-snug text-muted">
                        {template.category}
                      </span>
                      {selected && (
                        <CheckCircle2 className="absolute right-2 top-2 h-4 w-4 fill-accent text-bg" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="np-name" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted">
                Project Name
              </label>
              <input
                id="np-name"
                ref={nameInputRef}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="My Agentic Game"
                disabled={submitting}
                className="input-base"
              />
            </div>

            <div>
              <label htmlFor="np-engine" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted">
                Engine Version
              </label>
              <select
                id="np-engine"
                value={engineVersion}
                onChange={(event) => setEngineVersion(event.target.value)}
                disabled={submitting}
                className="input-base cursor-pointer appearance-none"
              >
                {ENGINE_VERSIONS.map((version) => (
                  <option key={version} value={version}>
                    Godot {version}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="np-location" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted">
              Location
            </label>
            <div className="flex items-center gap-2">
              <input
                id="np-location"
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="C:\Users\you\Projects\my-agentic-game"
                disabled={submitting}
                className="input-base flex-1"
              />
              <button
                type="button"
                onClick={handleBrowse}
                disabled={submitting}
                className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-borderc px-3 text-sm font-medium text-text transition-colors hover:border-primary/50 hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FolderTree className="h-4 w-4" />
                Browse
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="np-description" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted">
              Description <span className="normal-case tracking-normal">(optional)</span>
            </label>
            <textarea
              id="np-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="A short summary of what this project will become."
              rows={3}
              disabled={submitting}
              className="w-full resize-none rounded-lg border border-borderc bg-bg px-3 py-2 text-sm text-text placeholder:text-muted transition-colors focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-borderc px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="inline-flex h-9 items-center rounded-lg border border-borderc px-4 text-sm font-medium text-text transition-colors hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={submitting || loadingTemplates}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-primary to-accent px-4 text-sm font-semibold text-white shadow-md shadow-primary/25 transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {submitting ? 'Creating...' : 'Create Project'}
          </button>
        </div>
      </div>
    </div>
  );
}
