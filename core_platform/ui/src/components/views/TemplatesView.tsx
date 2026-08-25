import { useEffect, useState } from 'react';
import { LayoutTemplate, Loader2, Plus } from 'lucide-react';
import { desktopApi } from '../../api/desktop_api';
import type { ProjectRecord, TemplateInfo } from '../../types';
import { useToast } from '../common/Toasts';
import NewProjectModal from '../modals/NewProjectModal';

export default function TemplatesView() {
  const { push } = useToast();
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    desktopApi
      .listTemplates()
      .then((res) => {
        if (cancelled) return;
        setTemplates(res.templates);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load templates.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selected = templates.find((t) => t.template_id === selectedTemplateId) ?? undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-borderc px-6 py-5">
        <h1 className="text-lg font-semibold text-white">Project Templates</h1>
        <p className="mt-0.5 text-sm text-muted">
          Start from a curated scaffold. Each template wires up agents, scenes and tooling for its
          genre.
        </p>
      </header>

      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex h-64 items-center justify-center text-muted">
            <Loader2 className="mr-3 h-6 w-6 animate-spin" />
            <span className="text-sm">Loading templates...</span>
          </div>
        ) : loadError ? (
          <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {loadError}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {templates.map((template) => (
              <article
                key={template.template_id}
                className="group flex flex-col rounded-xl border border-borderc bg-surface p-5 transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg hover:shadow-black/30"
              >
                <div className="mb-3 flex items-start justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-accent/25 to-primary/25">
                    <LayoutTemplate className="h-5 w-5 text-accent" />
                  </div>
                  <span className="rounded-full border border-borderc bg-bg px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                    {template.category}
                  </span>
                </div>

                <h3 className="text-sm font-semibold text-white">{template.name}</h3>
                <p className="mt-1.5 flex-1 text-xs leading-relaxed text-muted">
                  {template.description}
                </p>

                <button
                  type="button"
                  onClick={() => setSelectedTemplateId(template.template_id)}
                  className="mt-4 inline-flex h-8 w-fit items-center gap-1.5 rounded-lg border border-borderc px-3 text-xs font-medium text-text transition-colors hover:border-primary/50 hover:bg-primary/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create Project
                </button>
              </article>
            ))}
          </div>
        )}
      </div>

      {selected && (
        <NewProjectModal
          initialTemplateId={selected.template_id}
          onClose={() => setSelectedTemplateId(null)}
          onCreated={(project: ProjectRecord) => {
            push(`Project "${project.name}" created successfully.`, 'success');
          }}
        />
      )}
    </div>
  );
}
