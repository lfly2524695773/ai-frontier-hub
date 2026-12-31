import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  ExternalLink,
  FolderGit2,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { HighlightText } from '../components/HighlightText';
import { UnifiedSearchBar } from '../components/UnifiedSearchBar';
import projectsRaw from '../data/projects.json';
import type { ProjectItem, SearchSettingsProps } from '../types';
import { compileSearch, evaluateFieldsSearch } from '../utils/searchMatcher';

const projects = projectsRaw as ProjectItem[];

const PROJECTS_SEARCH_PLACEHOLDERS = {
  fuzzy: '模糊搜索项目名、简介、技术栈或架构亮点（支持多词/容错/跳字，如 katex rag、echarts）...',
  exact: '精准匹配连续字面文本（如 course2notebook、SQLite、Gemini API）...',
  regex: '正则表达式匹配（如 Python|TypeScript、RAG|ECharts、\\$.+?\\$）...',
};

export function ProjectsPage({
  highlightEnabled,
  onToggleHighlight,
  searchMode,
  onSearchModeChange,
  caseSensitive,
  onToggleCaseSensitive,
  slashShortcutEnabled,
}: SearchSettingsProps) {
  const [selectedTech, setSelectedTech] = useState<string>('全部');
  const [query, setQuery] = useState('');

  const techOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of projects) {
      for (const tech of p.techStack) {
        set.add(tech);
      }
    }
    return ['全部', ...Array.from(set)];
  }, []);

  const compiled = useMemo(
    () => compileSearch(query, searchMode, searchMode === 'fuzzy' ? false : caseSensitive),
    [query, searchMode, caseSensitive],
  );

  const techFilteredProjects = useMemo(() => {
    if (selectedTech === '全部') return projects;
    return projects.filter((p) => p.techStack.includes(selectedTech));
  }, [selectedTech]);

  const evaluatedProjects = useMemo(() => {
    if (compiled.error) {
      return techFilteredProjects.map((project) => ({
        project,
        matched: true,
        matchCount: 0,
        plan: null,
      }));
    }

    return techFilteredProjects
      .map((project) => {
        const fields = [
          project.name,
          project.status,
          project.tagline,
          ...project.techStack,
          ...project.highlights,
        ];
        const result = evaluateFieldsSearch(fields, compiled);
        return {
          project,
          ...result,
        };
      })
      .filter((entry) => entry.matched);
  }, [techFilteredProjects, compiled]);

  const totalMatches = useMemo(
    () => evaluatedProjects.reduce((sum, entry) => sum + entry.matchCount, 0),
    [evaluatedProjects],
  );

  const handleResetFilters = () => {
    setQuery('');
    setSelectedTech('全部');
  };

  return (
    <div className="space-y-5">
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

      {/* Unified Search + Tech Stack Filter Pills */}
      <UnifiedSearchBar
        query={query}
        onQueryChange={setQuery}
        searchMode={searchMode}
        onSearchModeChange={onSearchModeChange}
        caseSensitive={caseSensitive}
        onToggleCaseSensitive={onToggleCaseSensitive}
        highlightEnabled={highlightEnabled}
        onToggleHighlight={onToggleHighlight}
        slashShortcutEnabled={slashShortcutEnabled}
        compiled={compiled}
        ariaLabel="搜索项目作品内容"
        sectionAriaLabel="项目搜索与技术栈筛选"
        placeholders={PROJECTS_SEARCH_PLACEHOLDERS}
        matchedCount={evaluatedProjects.length}
        totalCount={techFilteredProjects.length}
        itemUnit="个项目"
        totalMatches={totalMatches}
      >
        <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-2.5 dark:border-zinc-800/80">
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
      </UnifiedSearchBar>

      {/* Cards Grid or Empty State */}
      {evaluatedProjects.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-zinc-300 bg-white/60 p-10 text-center dark:border-zinc-700 dark:bg-zinc-900/30">
          <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
            {query.trim()
              ? `没有匹配 “${query.trim()}” 的项目作品`
              : '当前技术栈筛选条件下暂无匹配项目'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {query.trim() && searchMode !== 'fuzzy' && (
              <button
                type="button"
                onClick={() => onSearchModeChange('fuzzy')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400"
              >
                <span>切换至模糊查找重试</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>重置筛选</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {evaluatedProjects.map(({ project, plan, matchCount }) => (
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
                        <HighlightText
                          text={project.name}
                          plan={plan}
                          enabled={highlightEnabled}
                        />
                      </h2>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        <HighlightText
                          text={project.status}
                          plan={plan}
                          enabled={highlightEnabled}
                        />
                      </span>
                    </div>
                  </div>

                  {compiled.isActive && matchCount > 0 && (
                    <span className="shrink-0 rounded bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                      {matchCount} 处匹配
                    </span>
                  )}
                </div>

                {/* Tagline */}
                <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
                  <HighlightText
                    text={project.tagline}
                    plan={plan}
                    enabled={highlightEnabled}
                  />
                </p>

                {/* Tech Stack */}
                <div className="flex flex-wrap gap-1.5">
                  {project.techStack.map((tech) => (
                    <span
                      key={tech}
                      className="rounded-md border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 font-mono text-[11px] text-zinc-700 dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-300"
                    >
                      <HighlightText text={tech} plan={plan} enabled={highlightEnabled} />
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
                        <span>
                          <HighlightText text={item} plan={plan} enabled={highlightEnabled} />
                        </span>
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
      )}
    </div>
  );
}
