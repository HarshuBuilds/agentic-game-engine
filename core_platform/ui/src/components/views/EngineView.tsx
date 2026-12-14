import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Box, Cpu, Play, Square, RefreshCw, Terminal, Zap } from 'lucide-react';
import { DesktopApi } from '../../api/desktop_api';
import type { GodotStatus, GodotLogEntry, GodotTreeNode, OpenCodeStatus } from '../../types';

const api = new DesktopApi();

interface EngineViewProps {
  onNavigate: (view: 'agents') => void;
}

export default function EngineView({ onNavigate }: EngineViewProps) {
  const [status, setStatus] = useState<GodotStatus | null>(null);
  const [logs, setLogs] = useState<GodotLogEntry[]>([]);
  const [tree, setTree] = useState<GodotTreeNode | null>(null);
  const [projects, setProjects] = useState<Array<{ project_id: string; name: string; path: string }>>([]);
  const [selectedProject, setSelectedProject] = useState('');
  const [nodeParent, setNodeParent] = useState('root');
  const [nodeType, setNodeType] = useState('MeshInstance3D');
  const [nodeName, setNodeName] = useState('NewNode');
  const [propPath, setPropPath] = useState('');
  const [propName, setPropName] = useState('visible');
  const [propValue, setPropValue] = useState('true');
  const [opencodeStatus, setOpencodeStatus] = useState<OpenCodeStatus | null>(null);
  const [ocPrompt, setOcPrompt] = useState('');
  const [ocOutput, setOcOutput] = useState('');
  const [ocRunning, setOcRunning] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  const pollStatus = useCallback(async () => {
    try {
      const s = await api.getGodotStatus();
      setStatus(s);
    } catch { /* not attached */ }
  }, []);

  const pollLogs = useCallback(async () => {
    try {
      const l = await api.getGodotLogs();
      setLogs(l.events ?? []);
    } catch { /* ignore */ }
  }, []);

  const pollTree = useCallback(async () => {
    try {
      const t = await api.getGodotTree();
      setTree(t.root ?? null);
    } catch { /* ignore */ }
  }, []);

  const pollOpencode = useCallback(async () => {
    try {
      const s = await api.getOpenCodeStatus();
      setOpencodeStatus(s);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    api.getProjects().then((p) => {
      setProjects(p.projects ?? []);
      if (p.projects?.[0]) setSelectedProject(p.projects[0].project_id);
    }).catch(() => {});
    pollStatus();
    pollOpencode();
    const si = setInterval(pollStatus, 1000);
    const li = setInterval(pollLogs, 1500);
    const ti = setInterval(pollTree, 3000);
    const oi = setInterval(pollOpencode, 5000);
    return () => { clearInterval(si); clearInterval(li); clearInterval(ti); clearInterval(oi); };
  }, [pollStatus, pollLogs, pollTree, pollOpencode]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  const attached = status?.attached ?? false;
  const isAgentic = status?.engine_info?.is_agentic_build ?? false;
  const fps = status?.latest_frame?.fps ?? 0;

  const handleAttach = async (mode: string) => {
    try {
      await api.attachGodot({ project_id: selectedProject, mode });
      await pollStatus();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDetach = async () => {
    try { await api.detachGodot(); await pollStatus(); } catch { /* ignore */ }
  };

  const handleNodeAdd = async () => {
    try { await api.godotNodeAdd({ parent: nodeParent, type: nodeType, name: nodeName }); await pollTree(); } catch { /* ignore */ }
  };

  const handlePropSet = async () => {
    try {
      const val = propValue === 'true' ? true : propValue === 'false' ? false : Number(propValue) || propValue;
      await api.godotNodeProperty({ path: propPath, property: propName, value: val });
    } catch { /* ignore */ }
  };

  const handleOcRun = async () => {
    setOcRunning(true);
    setOcOutput('');
    try {
      const r = await api.runOpenCode({ prompt: ocPrompt });
      setOcOutput(r.output ?? '');
    } catch (e) {
      setOcOutput(e instanceof Error ? e.message : String(e));
    } finally {
      setOcRunning(false);
    }
  };

  const renderTreeNode = (node: GodotTreeNode, depth: number): React.ReactNode => (
    <div key={node.path} style={{ paddingLeft: depth * 12 }} className="flex items-center gap-1 py-0.5 text-xs">
      <Box className="h-3 w-3 text-muted" />
      <span className="text-text">{node.name}</span>
      <span className="text-muted">({node.class})</span>
      {node.children && node.children.length > 0 && (
        <div className="w-full">{node.children.map((c) => renderTreeNode(c, depth + 1))}</div>
      )}
    </div>
  );

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <div>
          <h1 className="font-display text-xl font-bold text-white">Agentic Godot Runtime</h1>
          <p className="text-sm text-muted">Modified Godot 4.7 fork with embedded age_bridge WebSocket server</p>
        </div>

        <div className="rounded-xl border border-borderc bg-surface/60 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${isAgentic ? 'bg-emerald-500/20' : 'bg-amber-500/20'}`}>
                <Cpu className={`h-5 w-5 ${isAgentic ? 'text-emerald-400' : 'text-amber-400'}`} />
              </div>
              <div>
                <p className="font-medium text-white">
                  {status?.engine_info ? `${status.engine_info.name} v${status.engine_info.version}` : 'Godot Engine'}
                </p>
                <p className="text-xs text-muted">
                  {isAgentic ? 'AGENTIC BUILD — age_bridge active' : attached ? 'Bridge active (vanilla?)' : 'Not attached'}
                </p>
              </div>
            </div>
            {isAgentic && (
              <span className="rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-semibold text-emerald-400">
                AGENTIC BUILD
              </span>
            )}
          </div>
          {status?.last_error && (
            <p className="mt-2 rounded bg-red-500/10 px-3 py-1.5 text-xs text-red-400">{status.last_error}</p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="rounded-xl border border-borderc bg-surface/60 p-4">
            <p className="text-xs text-muted">FPS</p>
            <p className="mt-1 font-display text-2xl font-bold text-white">{fps.toFixed(0)}</p>
            {status?.fps_history && status.fps_history.length > 1 && (
              <div className="mt-2 flex h-8 items-end gap-0.5">
                {status.fps_history.slice(-30).map((s, i) => (
                  <div key={i} className="w-1.5 rounded-t bg-primary/60" style={{ height: `${Math.min(100, (s.fps / 120) * 100)}%` }} />
                ))}
              </div>
            )}
          </div>
          <div className="rounded-xl border border-borderc bg-surface/60 p-4">
            <p className="text-xs text-muted">Process</p>
            <p className="mt-1 text-sm text-white">
              {attached ? `PID ${status?.pid} · Port ${status?.port}` : 'Not running'}
            </p>
            <p className="text-xs text-muted">
              {attached ? `Uptime ${((status?.uptime_ms ?? 0) / 1000).toFixed(0)}s · ${status?.process_status}` : '—'}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-borderc bg-surface/60 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedProject}
              onChange={(e) => setSelectedProject(e.target.value)}
              className="rounded-lg border border-borderc bg-bg px-3 py-1.5 text-sm text-text"
            >
              {projects.map((p) => <option key={p.project_id} value={p.project_id}>{p.name}</option>)}
            </select>
            <button onClick={() => handleAttach('windowed_game')} disabled={attached}
              className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
              <Play className="h-3.5 w-3.5" /> Launch 3D
            </button>
            <button onClick={() => handleAttach('headless_editor')} disabled={attached}
              className="flex items-center gap-1.5 rounded-lg border border-borderc px-3 py-1.5 text-sm text-text disabled:opacity-40">
              <Cpu className="h-3.5 w-3.5" /> Headless Editor
            </button>
            <button onClick={handleDetach} disabled={!attached}
              className="flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-sm text-red-400 disabled:opacity-40">
              <Square className="h-3.5 w-3.5" /> Detach
            </button>
            <button onClick={() => { pollStatus(); pollTree(); }}
              className="flex items-center gap-1.5 rounded-lg border border-borderc px-3 py-1.5 text-sm text-text">
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="rounded-xl border border-borderc bg-surface/60 p-4">
            <div className="mb-2 flex items-center gap-2">
              <Activity className="h-4 w-4 text-primary" />
              <p className="text-sm font-medium text-white">Scene Tree</p>
            </div>
            <div className="max-h-64 overflow-y-auto">
              {tree ? renderTreeNode(tree, 0) : <p className="text-xs text-muted">Not attached</p>}
            </div>
          </div>
          <div className="rounded-xl border border-borderc bg-surface/60 p-4">
            <div className="mb-2 flex items-center gap-2">
              <Terminal className="h-4 w-4 text-primary" />
              <p className="text-sm font-medium text-white">Logs</p>
            </div>
            <div ref={logRef} className="max-h-64 overflow-y-auto font-mono text-[11px]">
              {logs.slice(-50).map((l, i) => (
                <div key={i} className={l.level === 'error' ? 'text-red-400' : l.level === 'warning' ? 'text-amber-400' : 'text-muted'}>
                  {l.message}
                </div>
              ))}
              {logs.length === 0 && <p className="text-muted">No logs</p>}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-borderc bg-surface/60 p-4">
          <div className="mb-3 flex items-center gap-2">
            <Zap className="h-4 w-4 text-primary" />
            <p className="text-sm font-medium text-white">Node Tools</p>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <p className="mb-1 text-xs text-muted">Add Child</p>
              <div className="flex gap-1">
                <input value={nodeParent} onChange={(e) => setNodeParent(e.target.value)} placeholder="parent"
                  className="w-20 rounded border border-borderc bg-bg px-2 py-1 text-xs text-text" />
                <input value={nodeType} onChange={(e) => setNodeType(e.target.value)} placeholder="type"
                  className="w-24 rounded border border-borderc bg-bg px-2 py-1 text-xs text-text" />
                <input value={nodeName} onChange={(e) => setNodeName(e.target.value)} placeholder="name"
                  className="w-20 rounded border border-borderc bg-bg px-2 py-1 text-xs text-text" />
                <button onClick={handleNodeAdd} className="rounded bg-primary px-2 py-1 text-xs text-white">Add</button>
              </div>
            </div>
            <div>
              <p className="mb-1 text-xs text-muted">Set Property</p>
              <div className="flex gap-1">
                <input value={propPath} onChange={(e) => setPropPath(e.target.value)} placeholder="path"
                  className="w-20 rounded border border-borderc bg-bg px-2 py-1 text-xs text-text" />
                <input value={propName} onChange={(e) => setPropName(e.target.value)} placeholder="prop"
                  className="w-16 rounded border border-borderc bg-bg px-2 py-1 text-xs text-text" />
                <input value={propValue} onChange={(e) => setPropValue(e.target.value)} placeholder="value"
                  className="w-16 rounded border border-borderc bg-bg px-2 py-1 text-xs text-text" />
                <button onClick={handlePropSet} className="rounded bg-primary px-2 py-1 text-xs text-white">Set</button>
              </div>
            </div>
            <div>
              <p className="mb-1 text-xs text-muted">OpenCode Daemon</p>
              <div className="flex gap-1">
                <button onClick={async () => { try { await api.startOpenCode(); pollOpencode(); } catch { /* */ } }}
                  className="rounded bg-emerald-600 px-2 py-1 text-xs text-white">Start</button>
                <button onClick={async () => { try { await api.stopOpenCode(); pollOpencode(); } catch { /* */ } }}
                  className="rounded border border-red-500/30 px-2 py-1 text-xs text-red-400">Stop</button>
                <button onClick={() => onNavigate('agents')} className="rounded border border-borderc px-2 py-1 text-xs text-text">Console</button>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-borderc bg-surface/60 p-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-medium text-white">OpenCode (forked daemon)</p>
            <span className={`rounded-full px-2 py-0.5 text-xs ${opencodeStatus?.healthy ? 'bg-emerald-500/20 text-emerald-400' : 'bg-muted/20 text-muted'}`}>
              {opencodeStatus?.healthy ? 'Healthy' : opencodeStatus?.running ? 'Starting…' : 'Stopped'}
            </span>
          </div>
          {opencodeStatus && (
            <p className="mb-2 text-xs text-muted">
              {opencodeStatus.installed ? `Binary: ${opencodeStatus.bin_path}` : 'OpenCode binary not found — build mods/opencode first'}
              {opencodeStatus.running && ` · PID ${opencodeStatus.pid} · Port ${opencodeStatus.port}`}
            </p>
          )}
          <textarea value={ocPrompt} onChange={(e) => setOcPrompt(e.target.value)} rows={2}
            placeholder="Prompt for the OpenCode agent…"
            className="mb-2 w-full rounded-lg border border-borderc bg-bg px-3 py-2 text-sm text-text" />
          <div className="flex gap-2">
            <button onClick={handleOcRun} disabled={ocRunning || !opencodeStatus?.healthy}
              className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
              <Play className="h-3.5 w-3.5" /> {ocRunning ? 'Running…' : 'Run'}
            </button>
          </div>
          {ocOutput && (
            <pre className="mt-2 max-h-40 overflow-y-auto rounded-lg bg-bg p-3 font-mono text-xs text-text">{ocOutput}</pre>
          )}
        </div>
      </div>
    </div>
  );
}
