import { BookOpen, Bot, Cpu, FolderKanban, Hexagon, LayoutTemplate, Settings, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DesktopApi } from '../../api/desktop_api';
import type { GodotStatus, ViewId } from '../../types';

const api = new DesktopApi();

interface SidebarProps {
  active: ViewId;
  onNavigate: (view: ViewId) => void;
}

const NAV_ITEMS: Array<{ id: ViewId; label: string; icon: typeof FolderKanban }> = [
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'templates', label: 'Templates', icon: LayoutTemplate },
  { id: 'agents', label: 'Agent Console', icon: Bot },
  { id: 'engine', label: 'Engine Live', icon: Cpu },
  { id: 'learn', label: 'Learn & Docs', icon: BookOpen },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'security', label: 'Security', icon: ShieldCheck },
];

export default function Sidebar({ active, onNavigate }: SidebarProps) {
  const [godotStatus, setGodotStatus] = useState<GodotStatus | null>(null);

  useEffect(() => {
    const poll = async () => {
      try {
        const s = await api.getGodotStatus();
        setGodotStatus(s);
      } catch { /* ignore */ }
    };
    poll();
    const i = setInterval(poll, 10000);
    return () => clearInterval(i);
  }, []);

  const isAgentic = godotStatus?.engine_info?.is_agentic_build ?? false;
  const attached = godotStatus?.attached ?? false;

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-borderc bg-surface/60">
      <div className="flex items-center gap-3 px-5 pb-5 pt-6">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-primary shadow-lg shadow-primary/25">
          <Hexagon className="h-5 w-5 text-white" strokeWidth={2.25} />
        </div>
        <div>
          <p className="font-display text-sm font-semibold tracking-wide text-white">
            Agentic Engine
          </p>
          <p className="text-[11px] text-muted">Desktop Launcher</p>
        </div>
      </div>

      <nav aria-label="Main navigation" className="mt-1 flex flex-col gap-1 px-3">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 ${
                isActive
                  ? 'bg-primary/15 text-white ring-1 ring-inset ring-primary/30'
                  : 'text-muted hover:bg-white/5 hover:text-text'
              }`}
            >
              <Icon
                className={`h-4 w-4 transition-colors ${
                  isActive ? 'text-accent' : 'text-muted group-hover:text-text'
                }`}
              />
              {item.label}
            </button>
          );
        })}
      </nav>

      <div className="mt-auto px-4 pb-5">
        <div className="rounded-xl border border-borderc bg-bg/60 p-3.5">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className={`absolute inline-flex h-full w-full rounded-full ${attached ? 'bg-emerald-400 opacity-60 animate-ping' : 'bg-muted opacity-40'}`} />
              <span className={`relative inline-flex h-2 w-2 rounded-full ${attached ? (isAgentic ? 'bg-emerald-400' : 'bg-amber-400') : 'bg-muted'}`} />
            </span>
            <p className="text-xs font-medium text-text">
              {godotStatus?.engine_info ? `${godotStatus.engine_info.name} ${godotStatus.engine_info.version}` : 'GodotAGE 4.7.2 Runtime'}
            </p>
          </div>
          <p className="mt-1 pl-4 text-[11px] text-muted">
            {attached ? (isAgentic ? 'Agentic build — bridge active' : 'Bridge active') : 'Ready'}
          </p>
        </div>
      </div>
    </aside>
  );
}
