import { useState } from 'react';
import Sidebar from './components/layout/Sidebar';
import ProjectsView from './components/views/ProjectsView';
import TemplatesView from './components/views/TemplatesView';
import AgentsView from './components/views/AgentsView';
import EngineView from './components/views/EngineView';
import LearnView from './components/views/LearnView';
import SettingsView from './components/views/SettingsView';
import SecurityView from './components/views/SecurityView';
import { ToastProvider } from './components/common/Toasts';
import type { ViewId } from './types';

export default function App() {
  const [view, setView] = useState<ViewId>('projects');

  return (
    <ToastProvider>
      <div className="flex h-screen w-screen overflow-hidden bg-bg font-display text-text">
        <Sidebar active={view} onNavigate={setView} />

        <main className="flex min-w-0 flex-1 flex-col">
          {view === 'projects' && <ProjectsView onBrowseTemplates={() => setView('templates')} />}
          {view === 'templates' && <TemplatesView />}
          {view === 'agents' && <AgentsView />}
          {view === 'engine' && <EngineView onNavigate={setView} />}
          {view === 'learn' && <LearnView />}
          {view === 'settings' && <SettingsView />}
          {view === 'security' && <SecurityView />}
        </main>
      </div>
    </ToastProvider>
  );
}
