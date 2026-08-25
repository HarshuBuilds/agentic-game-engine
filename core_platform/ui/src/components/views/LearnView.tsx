import { Bot, BrainCircuit, Compass, FileCode2, Layers, Rocket } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useToast } from '../common/Toasts';

interface DocCard {
  icon: LucideIcon;
  title: string;
  description: string;
}

const DOC_CARDS: DocCard[] = [
  {
    icon: Rocket,
    title: 'Getting Started',
    description:
      'Install the Godot runtime, create your first project and launch the editor in minutes.',
  },
  {
    icon: Layers,
    title: 'Modules Overview',
    description:
      'How the Platform Core, Runtime, Agents, LLM Providers and Editor Bridge fit together.',
  },
  {
    icon: Bot,
    title: 'Agent Authoring',
    description:
      'Define agent behaviors, goals, perception and tools that drive gameplay decisions.',
  },
  {
    icon: BrainCircuit,
    title: 'LLM Providers',
    description:
      'Connect OpenAI, Anthropic, Gemini or local Ollama models and route them per agent.',
  },
  {
    icon: FileCode2,
    title: 'Scripting API',
    description:
      'Reference documentation for scenes, entities, events and the agentic scripting surface.',
  },
  {
    icon: Compass,
    title: 'Tutorials',
    description:
      'Step-by-step guided projects, from a single autonomous NPC to full emergent simulations.',
  },
];

export default function LearnView() {
  const { push } = useToast();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-borderc px-6 py-5">
        <h1 className="text-lg font-semibold text-white">Learn &amp; Docs</h1>
        <p className="mt-0.5 text-sm text-muted">
          Guides and reference material covering every module of the Agentic Game Engine.
        </p>
      </header>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {DOC_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <a
                key={card.title}
                href="#"
                onClick={(event) => {
                  event.preventDefault();
                  push('The documentation portal ships in a later wave.', 'info');
                }}
                className="group flex flex-col rounded-xl border border-borderc bg-surface p-5 transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-primary/5 hover:shadow-lg hover:shadow-black/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
              >
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-accent/25 to-primary/25 transition-colors group-hover:from-accent/40 group-hover:to-primary/40">
                  <Icon className="h-5 w-5 text-accent" />
                </div>
                <h3 className="text-sm font-semibold text-white">{card.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">{card.description}</p>
                <span className="mt-4 text-xs font-medium text-accent opacity-80 transition-opacity group-hover:opacity-100">
                  Read more &rarr;
                </span>
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}
