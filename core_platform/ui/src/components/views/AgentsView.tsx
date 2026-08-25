import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Network,
  Play,
  RefreshCw,
  Repeat,
  Search,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { desktopApi } from '../../api/desktop_api';
import type {
  JobRecord,
  ProjectRecord,
  SearchHit,
  ToolExecutionComplete,
  ToolInfo,
} from '../../types';
import { useToast } from '../common/Toasts';

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function toJsonBlock(value: unknown): string {
  if (value === undefined || value === null) return '';
  try {
    const text = JSON.stringify(value, null, 2);
    return typeof text === 'string' ? text : String(value);
  } catch {
    return String(value);
  }
}

function summarizeStats(stats: unknown): string {
  const text = toJsonBlock(stats).replace(/\s+/g, ' ');
  if (!text) return 'done';
  return text.length > 140 ? `${text.slice(0, 140)}...` : text;
}

function highlightMatch(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const index = text.toLowerCase().indexOf(q.toLowerCase());
  if (index === -1) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark className="rounded-sm bg-accent/40 px-0.5 text-white">{text.slice(index, index + q.length)}</mark>
      {text.slice(index + q.length)}
    </>
  );
}

const RISK_STYLES: Record<string, string> = {
  LOW: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  MEDIUM: 'border-yellow-500/40 bg-yellow-500/10 text-yellow-300',
  HIGH: 'border-orange-500/40 bg-orange-500/10 text-orange-300',
  CRITICAL: 'border-red-500/50 bg-red-500/10 text-red-300',
};

function RiskBadge({ level }: { level: string }) {
  const style = RISK_STYLES[level] ?? 'border-borderc bg-bg text-muted';
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${style}`}>
      {level || 'Unknown'}
    </span>
  );
}

function StatusChip({ job }: { job: JobRecord }) {
  if (job.status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/50 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Completed
      </span>
    );
  }
  if (job.status === 'escalated') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/50 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-300">
        <AlertTriangle className="h-3.5 w-3.5" />
        Escalated
      </span>
    );
  }
  if (job.status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/50 bg-red-500/10 px-2.5 py-1 text-xs font-semibold text-red-300">
        <XCircle className="h-3.5 w-3.5" />
        Failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/50 bg-primary/15 px-2.5 py-1 text-xs font-semibold text-primary">
      <Loader2 className="h-3.5 w-3.5 animate-spin" />
      Running
    </span>
  );
}

export default function AgentsView() {
  const { push } = useToast();

  // Shared project list
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [projectId, setProjectId] = useState('');
  const selectedProject = projects.find((p) => p.project_id === projectId) ?? null;

  // Runner state
  const [prompt, setPrompt] = useState('');
  const [starting, setStarting] = useState<'idle' | 'loop' | 'orchestrate'>('idle');
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<JobRecord | null>(null);

  // Search state
  const [searchProjectId, setSearchProjectId] = useState('');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [reindexing, setReindexing] = useState(false);

  // Tool registry state
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [toolsLoading, setToolsLoading] = useState(true);
  const [selectedTool, setSelectedTool] = useState<ToolInfo | null>(null);
  const [inputsText, setInputsText] = useState('{}');
  const [approvalReason, setApprovalReason] = useState<string | null>(null);
  const [execution, setExecution] = useState<ToolExecutionComplete | null>(null);
  const [execBusy, setExecBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    desktopApi
      .getProjects()
      .then((res) => {
        if (cancelled) return;
        setProjects(res.projects);
        setSearchProjectId((current) => current || res.projects[0]?.project_id || '');
      })
      .catch((err: unknown) => {
        if (!cancelled)
          push(errorMessage(err, 'Failed to load projects.'), 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [push]);

  useEffect(() => {
    let cancelled = false;
    desktopApi
      .listTools()
      .then((res) => {
        if (!cancelled) setTools(res.tools ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) push(errorMessage(err, 'Failed to load the tool registry.'), 'error');
      })
      .finally(() => {
        if (!cancelled) setToolsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [push]);

  // Poll job status every 1.5s while it runs.
  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    let timer: number | undefined;

    const tick = async () => {
      try {
        const current = await desktopApi.getJob(jobId);
        if (cancelled) return;
        setJob(current);
        if (current.status !== 'running') {
          if (timer !== undefined) window.clearInterval(timer);
          if (current.status === 'completed') {
            push('Agent job completed successfully.', 'success');
          } else if (current.status === 'escalated') {
            push('Agent job escalated and needs your review.', 'info');
          } else if (current.status === 'failed') {
            push(current.error || 'Agent job failed.', 'error');
          }
        }
      } catch (err: unknown) {
        if (cancelled) return;
        if (timer !== undefined) window.clearInterval(timer);
        push(errorMessage(err, 'Lost contact with the job runner.'), 'error');
      }
    };

    void tick();
    timer = window.setInterval(() => {
      void tick();
    }, 1500);

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [jobId, push]);

  const startRun = async (kind: 'loop' | 'orchestrate') => {
    const trimmedPrompt = prompt.trim();
    if (!selectedProject || !trimmedPrompt || starting !== 'idle') return;
    if (job && job.status === 'running') {
      push('A job is already running. Wait for it to finish first.', 'info');
      return;
    }
    setStarting(kind);
    try {
      const res =
        kind === 'loop'
          ? await desktopApi.runAutonomousLoop({
              project_id: selectedProject.project_id,
              prompt: trimmedPrompt,
            })
          : await desktopApi.startOrchestration({
              project_id: selectedProject.project_id,
              prompt: trimmedPrompt,
            });
      const id = 'loop_id' in res ? res.loop_id : res.run_id;
      setJob(null);
      setJobId(id);
      push(
        `${kind === 'loop' ? 'Autonomous loop' : 'Multi-agent build'} started (${id}).`,
        'info',
      );
    } catch (err: unknown) {
      push(errorMessage(err, 'Could not start the agent run.'), 'error');
    } finally {
      setStarting('idle');
    }
  };

  const runSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target =
      projects.find((p) => p.project_id === searchProjectId) ?? projects[0] ?? null;
    const trimmedQuery = query.trim();
    if (!target) {
      push('Create a project before searching its index.', 'info');
      return;
    }
    if (!trimmedQuery) {
      push('Enter a query to search for.', 'info');
      return;
    }
    setSearching(true);
    try {
      const res = await desktopApi.searchProjectIndex(target.path, trimmedQuery);
      setHits(res.results ?? []);
    } catch (err: unknown) {
      push(errorMessage(err, 'Search failed.'), 'error');
    } finally {
      setSearching(false);
    }
  };

  const handleReindex = async () => {
    const target =
      projects.find((p) => p.project_id === searchProjectId) ?? projects[0] ?? null;
    if (!target) {
      push('Create a project before reindexing.', 'info');
      return;
    }
    setReindexing(true);
    try {
      const res = await desktopApi.reindexProject(target.path);
      push(`Reindexed "${target.name}": ${summarizeStats(res.stats)}`, 'success');
    } catch (err: unknown) {
      push(errorMessage(err, 'Reindexing failed.'), 'error');
    } finally {
      setReindexing(false);
    }
  };

  const openToolDrawer = (tool: ToolInfo) => {
    setSelectedTool((current) => (current?.tool_id === tool.tool_id ? null : tool));
    setInputsText('{}');
    setApprovalReason(null);
    setExecution(null);
  };

  const executeSelectedTool = async (approved: boolean) => {
    if (!selectedTool || execBusy) return;
    let inputs: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(inputsText || '{}');
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('not an object');
      }
      inputs = parsed as Record<string, unknown>;
    } catch {
      push('Inputs must be a valid JSON object.', 'error');
      return;
    }

    setExecBusy(true);
    try {
      const res = await desktopApi.executeTool(selectedTool.tool_id, {
        inputs,
        ...(selectedProject ? { workspace_root: selectedProject.path } : {}),
        ...(approved ? { approved: true } : {}),
      });
      if (res.needs_approval === true) {
        setApprovalReason(res.reason);
        setExecution(null);
        push(`Approval required: ${res.reason}`, 'info');
      } else {
        setApprovalReason(null);
        setExecution(res);
        push(
          res.ok
            ? `Tool "${selectedTool.name}" finished successfully.`
            : `Tool "${selectedTool.name}" reported an error.`,
          res.ok ? 'success' : 'error',
        );
      }
    } catch (err: unknown) {
      push(errorMessage(err, `Executing "${selectedTool.name}" failed.`), 'error');
    } finally {
      setExecBusy(false);
    }
  };

  const jobTerminal = job !== null && job.status !== 'running';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-borderc px-6 py-5">
        <h1 className="text-lg font-semibold text-white">Agent Console</h1>
        <p className="mt-0.5 text-sm text-muted">
          Launch autonomous loops and multi-agent builds, run registered tools and query project indexes.
        </p>
      </header>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          {/* ------------------------------ Left column ----------------------------- */}
          <div className="flex min-w-0 flex-col gap-5">
            {/* Runner */}
            <section className="rounded-xl border border-borderc bg-surface p-5" aria-labelledby="runner-heading">
              <h2 id="runner-heading" className="text-sm font-semibold text-white">
                Agent Run
              </h2>

              <label htmlFor="runner-project" className="mt-4 block text-xs font-semibold uppercase tracking-wide text-muted">
                Project
              </label>
              <select
                id="runner-project"
                value={projectId}
                onChange={(event) => setProjectId(event.target.value)}
                className="input-base mt-1.5"
              >
                <option value="">Select a project...</option>
                {projects.map((project) => (
                  <option key={project.project_id} value={project.project_id}>
                    {project.name}
                  </option>
                ))}
              </select>

              <label htmlFor="runner-prompt" className="mt-4 block text-xs font-semibold uppercase tracking-wide text-muted">
                Prompt
              </label>
              <textarea
                id="runner-prompt"
                rows={5}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="Describe what the agents should build or change..."
                className="input-base mt-1.5 h-auto resize-y py-2 font-mono text-xs leading-relaxed"
              />

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void startRun('loop')}
                  disabled={starting !== 'idle' || !projectId || !prompt.trim()}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-primary to-accent px-4 text-sm font-semibold text-white shadow-md shadow-primary/25 transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {starting === 'loop' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Repeat className="h-4 w-4" />
                  )}
                  Run Autonomous Loop
                </button>
                <button
                  type="button"
                  onClick={() => void startRun('orchestrate')}
                  disabled={starting !== 'idle' || !projectId || !prompt.trim()}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-borderc px-4 text-sm font-medium text-text transition-colors hover:border-primary/50 hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {starting === 'orchestrate' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Network className="h-4 w-4" />
                  )}
                  Run Multi-Agent Build
                </button>
              </div>

              {jobId && (
                <div className="mt-4 rounded-lg border border-borderc bg-bg/60 p-4">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <StatusChip job={job ?? { id: jobId, kind: '', status: 'running' }} />
                    <span className="truncate font-mono text-xs text-muted">job {jobId}</span>
                  </div>

                  {job?.status === 'failed' && job.error && (
                    <p className="mt-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs leading-relaxed text-red-300">
                      {job.error}
                    </p>
                  )}

                  {jobTerminal && job.result !== undefined && job.result !== null && (
                    <pre className="mt-3 max-h-72 overflow-auto rounded-md border border-borderc bg-bg p-3 font-mono text-xs leading-relaxed text-text">
                      {toJsonBlock(job.result)}
                    </pre>
                  )}
                </div>
              )}
            </section>

            {/* Search */}
            <section className="rounded-xl border border-borderc bg-surface p-5" aria-labelledby="search-heading">
              <div className="flex items-center justify-between gap-2">
                <h2 id="search-heading" className="text-sm font-semibold text-white">
                  Project Search
                </h2>
                <button
                  type="button"
                  onClick={() => void handleReindex()}
                  disabled={reindexing}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-borderc px-2.5 text-xs font-medium text-text transition-colors hover:border-primary/50 hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${reindexing ? 'animate-spin' : ''}`} />
                  Reindex
                </button>
              </div>

              <form onSubmit={(event) => void runSearch(event)} className="mt-4 space-y-3">
                <select
                  value={searchProjectId}
                  onChange={(event) => setSearchProjectId(event.target.value)}
                  aria-label="Project to search"
                  className="input-base"
                >
                  {projects.length === 0 && <option value="">No projects available</option>}
                  {projects.map((project) => (
                    <option key={project.project_id} value={project.project_id}>
                      {project.name}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search the project index..."
                    aria-label="Search query"
                    className="input-base flex-1"
                  />
                  <button
                    type="submit"
                    disabled={searching}
                    className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-gradient-to-r from-primary to-accent px-3.5 text-sm font-semibold text-white shadow-md shadow-primary/25 transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {searching ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Search className="h-4 w-4" />
                    )}
                    Search
                  </button>
                </div>
              </form>

              {hits !== null && (
                <div className="mt-4 overflow-hidden rounded-lg border border-borderc">
                  {hits.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-muted">No results found.</p>
                  ) : (
                    <ul className="max-h-72 divide-y divide-borderc overflow-y-auto">
                      {hits.map((hit, index) => (
                        <li key={`${hit.path}-${index}`} className="px-4 py-3">
                          <div className="flex items-start justify-between gap-3">
                            <p className="min-w-0 truncate font-mono text-xs text-text" title={hit.path}>
                              {highlightMatch(hit.path, query)}
                            </p>
                            <span className="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-primary">
                              {typeof hit.score === 'number' ? hit.score.toFixed(3) : String(hit.score)}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">
                            {highlightMatch(hit.snippet, query)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* ------------------------------ Right column ---------------------------- */}
          <section className="min-w-0 rounded-xl border border-borderc bg-surface p-5" aria-labelledby="tools-heading">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Wrench className="h-4 w-4 text-accent" />
                <h2 id="tools-heading" className="text-sm font-semibold text-white">
                  Tool Registry
                </h2>
              </div>
              {!toolsLoading && (
                <span className="rounded-full border border-borderc bg-bg px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                  {tools.length} tools
                </span>
              )}
            </div>

            {toolsLoading ? (
              <div className="flex h-32 items-center justify-center text-muted">
                <Loader2 className="mr-3 h-5 w-5 animate-spin" />
                <span className="text-sm">Loading tools...</span>
              </div>
            ) : tools.length === 0 ? (
              <p className="mt-4 text-sm text-muted">No tools are registered.</p>
            ) : (
              <div className="mt-4 overflow-hidden rounded-lg border border-borderc">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-borderc bg-bg/60 text-xs uppercase tracking-wide text-muted">
                      <th scope="col" className="px-4 py-2 font-semibold">Tool</th>
                      <th scope="col" className="px-4 py-2 font-semibold">Name</th>
                      <th scope="col" className="hidden px-4 py-2 font-semibold md:table-cell">Category</th>
                      <th scope="col" className="px-4 py-2 text-right font-semibold">Risk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderc">
                    {tools.map((tool) => {
                      const isSelected = selectedTool?.tool_id === tool.tool_id;
                      return (
                        <tr
                          key={tool.tool_id}
                          onClick={() => openToolDrawer(tool)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              openToolDrawer(tool);
                            }
                          }}
                          tabIndex={0}
                          role="button"
                          aria-expanded={isSelected}
                          title={tool.description}
                          className={`cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60 ${
                            isSelected ? 'bg-primary/10' : 'hover:bg-white/5'
                          }`}
                        >
                          <td className="px-4 py-2.5 font-mono text-xs text-text">{tool.tool_id}</td>
                          <td className="px-4 py-2.5 font-medium text-text">{tool.name}</td>
                          <td className="hidden px-4 py-2.5 text-muted md:table-cell">{tool.category}</td>
                          <td className="px-4 py-2.5 text-right">
                            <RiskBadge level={String(tool.risk_level)} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Executor drawer */}
            {selectedTool && (
              <div className="mt-4 rounded-xl border border-borderc bg-bg/60 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">{selectedTool.name}</p>
                    <p className="mt-0.5 truncate font-mono text-xs text-muted">
                      {selectedTool.tool_id}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <RiskBadge level={String(selectedTool.risk_level)} />
                    <button
                      type="button"
                      onClick={() => openToolDrawer(selectedTool)}
                      aria-label="Close executor"
                      className="rounded-md p-1 text-muted transition-colors hover:bg-white/5 hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <p className="mt-2 text-xs leading-relaxed text-muted">{selectedTool.description}</p>
                <p className="mt-1 text-xs text-muted">
                  Timeout: {(selectedTool.execution_timeout_ms / 1000).toFixed(0)}s
                  {selectedProject ? (
                    <>
                      {' '}
                      &middot; Workspace: <span className="font-mono">{selectedProject.name}</span>
                    </>
                  ) : (
                    ' &middot; No workspace selected'
                  )}
                </p>

                <label htmlFor="tool-inputs" className="mt-3 block text-xs font-semibold uppercase tracking-wide text-muted">
                  Inputs (JSON)
                </label>
                <textarea
                  id="tool-inputs"
                  rows={5}
                  value={inputsText}
                  onChange={(event) => setInputsText(event.target.value)}
                  spellCheck={false}
                  className="input-base mt-1.5 h-auto resize-y py-2 font-mono text-xs leading-relaxed"
                />

                {approvalReason && (
                  <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2.5">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                    <p className="min-w-0 flex-1 text-xs leading-relaxed text-amber-200">
                      Approval required: {approvalReason}
                    </p>
                    <button
                      type="button"
                      onClick={() => void executeSelectedTool(true)}
                      disabled={execBusy}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-amber-500/90 px-3 text-xs font-semibold text-black transition-colors hover:bg-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {execBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      Approve &amp; Run
                    </button>
                  </div>
                )}

                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void executeSelectedTool(false)}
                    disabled={execBusy}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-primary to-accent px-3.5 text-xs font-semibold text-white shadow shadow-primary/25 transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {execBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    Execute
                  </button>
                </div>

                {execution && (
                  <div className="mt-3">
                    <p
                      className={`text-xs font-semibold ${
                        execution.ok ? 'text-emerald-300' : 'text-red-300'
                      }`}
                    >
                      {execution.ok ? 'Output' : 'Execution error'}
                    </p>
                    {!execution.ok && execution.error && (
                      <p className="mt-1.5 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs leading-relaxed text-red-300">
                        {execution.error}
                      </p>
                    )}
                    {execution.output !== undefined && execution.output !== null && (
                      <pre className="mt-1.5 max-h-64 overflow-auto rounded-md border border-borderc bg-bg p-3 font-mono text-xs leading-relaxed text-text">
                        {toJsonBlock(execution.output)}
                      </pre>
                    )}
                    {execution.ok && (execution.output === undefined || execution.output === null) && (
                      <p className="mt-1.5 text-xs text-muted">The tool returned no output.</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
