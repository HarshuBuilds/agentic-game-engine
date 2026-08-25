import type { ProjectRecord } from '../../types';
import ProjectCard from './ProjectCard';

interface ProjectGridProps {
  projects: ProjectRecord[];
  favoriteBusyIds: ReadonlySet<string>;
  onToggleFavorite: (project: ProjectRecord) => void;
  onOpen: (project: ProjectRecord) => void;
  onReveal: (project: ProjectRecord) => void;
  onDelete: (project: ProjectRecord) => void;
}

export default function ProjectGrid({
  projects,
  favoriteBusyIds,
  onToggleFavorite,
  onOpen,
  onReveal,
  onDelete,
}: ProjectGridProps) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {projects.map((project) => (
        <ProjectCard
          key={project.project_id}
          project={project}
          favoriteBusy={favoriteBusyIds.has(project.project_id)}
          onToggleFavorite={onToggleFavorite}
          onOpen={onOpen}
          onReveal={onReveal}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
}
