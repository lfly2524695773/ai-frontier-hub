import { useMemo, useState } from 'react';
import { CheckCircle2, Code2, ExternalLink, FolderGit2, Sparkles } from 'lucide-react';
import projectsRaw from '../data/projects.json';
import type { ProjectItem } from '../types';

const projects = projectsRaw as ProjectItem[];

export function ProjectsPage() {
  const [selectedTech, setSelectedTech] = useState<string>('全部');

  const techOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of projects) {
      for (const tech of p.techStack) {
        set.add(tech);
      }
    }
    return ['全部', ...Array.from(set)];
  }, []);

  const filteredProjects = useMemo(() => {
    if (selectedTech === '全部') return projects;
    return projects.filter((p) => p.techStack.includes(selectedTech));
  }, [selectedTech]);

  return (
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-zinc-900 sm:text-2xl dark:text-zinc-50">
            项目作品集
          </h1>
          <p className="text-xs leading-relaxed text-zinc-500 sm:text-sm dark:text-zinc-400">
            个人全栈与 AI 工程实践代表项目，聚焦本地化自动化工作流、数据归档分析与知识库工程。
          </p>
        </div>

        <span className="inline-flex w-fit items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1 font-mono text-[11px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
          <Code2 className="h-3.5 w-3.5 text-indigo-500" />
          <span>{projects.length} 个精选项目</span>
        </span>
      </header>

      {/* Tech Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {techOptions.map((tech) => {
          const active = selectedTech === tech;
          return (
            <button
              key={tech}
              type="button"
              onClick={() => setSelectedTech(tech)}
              className={[
                'rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium transition-colors',
                active
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                  : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800',
              ].join(' ')}
            >
              {tech}
            </button>
          );
        })}
      </div>

      {/* Cards Grid */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {filteredProjects.map((project) => (
          <article
            key={project.id}
            className="flex flex-col justify-between rounded-2xl border border-zinc-200/90 bg-white p-5 shadow-2xs transition-all hover:border-zinc-300 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900/55 dark:hover:border-zinc-700"
          >
            <div className="space-y-4">
              {/* Top Row */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                    <FolderGit2 className="h-4.5 w-4.5" />
                  </span>
                  <div>
                    <h2 className="font-mono text-base font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
                      {project.name}
                    </h2>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      {project.status}
                    </span>
                  </div>
                </div>
              </div>

              {/* Tagline */}
              <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
                {project.tagline}
              </p>

              {/* Tech Stack */}
              <div className="flex flex-wrap gap-1.5">
                {project.techStack.map((tech) => (
                  <span
                    key={tech}
                    className="rounded-md border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 font-mono text-[11px] text-zinc-700 dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-300"
                  >
                    {tech}
                  </span>
                ))}
              </div>

              {/* Architecture Highlights */}
              <div className="space-y-2 rounded-xl bg-zinc-50/90 p-3.5 dark:bg-zinc-950/60">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                  <span>核心架构亮点</span>
                </div>
                <ul className="space-y-1.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                  {project.highlights.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500/80 dark:text-indigo-400" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Footer Links */}
            <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-4 dark:border-zinc-800/80">
              <a
                href={project.githubUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <FolderGit2 className="h-3.5 w-3.5" />
                <span>GitHub 仓库</span>
                <ExternalLink className="h-3 w-3 opacity-70" />
              </a>

              {project.demoUrl && (
                <a
                  href={project.demoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <span>在线演示 / 文档</span>
                  <ExternalLink className="h-3 w-3 opacity-70" />
                </a>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
