import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Highlighter,
  Regex,
  Search,
  Sparkles,
  Target,
  Terminal,
  X,
} from 'lucide-react';
import { HighlightText } from '../components/HighlightText';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import cheatsheetRaw from '../content/cheatsheet.md?raw';
import type { SearchMode } from '../types';
import { parseCheatsheetSections } from '../utils/frontmatter';
import { compileSearch, evaluateSectionSearch } from '../utils/searchMatcher';

interface CheatsheetPageProps {
  highlightEnabled: boolean;
  onToggleHighlight: () => void;
  searchMode: SearchMode;
  onSearchModeChange: (mode: SearchMode) => void;
}

const MODE_META: Record<
  SearchMode,
  {
    label: string;
    placeholder: string;
    description: string;
    hint: string;
    icon: typeof Sparkles;
  }
> = {
  fuzzy: {
    label: '模糊',
    placeholder: '模糊搜索命令、模型或参数（支持多词/容错/跳字，如 uv lock、g35、crontab）...',
    description: '模糊查找：忽略大小写，支持空格多词、拼写容错与跳字匹配',
    hint: '模糊查找（支持多词空格、拼写容错与跳字匹配）',
    icon: Sparkles,
  },
  exact: {
    label: '精准',
    placeholder: '精准匹配连续字面文本（如 gemini-3.5-flash-lite、git reset --soft）...',
    description: '精准匹配：严格按完整连续字面文本匹配，可切换右侧 Aa 区分大小写',
    hint: '精准匹配（连续字面匹配）',
    icon: Target,
  },
  regex: {
    label: '正则',
    placeholder: '正则表达式匹配（如 git\\s+\\w+、gemini-[\\d.]+、--[a-z-]+）...',
    description: '正则表达式：使用 JavaScript RegExp 语法匹配，可切换右侧 Aa 区分大小写',
    hint: '正则表达式匹配',
    icon: Regex,
  },
};

const MODE_ORDER: SearchMode[] = ['fuzzy', 'exact', 'regex'];

export function CheatsheetPage({
  highlightEnabled,
  onToggleHighlight,
  searchMode,
  onSearchModeChange,
}: CheatsheetPageProps) {
  const parsed = useMemo(() => parseCheatsheetSections(cheatsheetRaw), []);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  const compiled = useMemo(
    () => compileSearch(query, searchMode, searchMode === 'fuzzy' ? false : caseSensitive),
    [query, searchMode, caseSensitive],
  );

  const evaluatedSections = useMemo(() => {
    if (compiled.error) {
      return parsed.sections.map((section) => ({
        section,
        matched: true,
        matchCount: 0,
        plan: null,
      }));
    }

    return parsed.sections
      .map((section) => {
        const result = evaluateSectionSearch(section.title, section.content, compiled);
        return {
          section,
          ...result,
        };
      })
      .filter((entry) => entry.matched);
  }, [parsed.sections, compiled]);

  const totalMatches = useMemo(
    () => evaluatedSections.reduce((sum, entry) => sum + entry.matchCount, 0),
    [evaluatedSections],
  );

  const toggleSection = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const expandAll = () => setCollapsedIds(new Set());
  const collapseAll = () => setCollapsedIds(new Set(parsed.sections.map((s) => s.id)));

  const activeMeta = MODE_META[searchMode];
  const hasQuery = query.trim().length > 0;

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <h1 className="text-xl font-bold tracking-tight text-zinc-900 sm:text-2xl dark:text-zinc-50">
          {parsed.title}
        </h1>
        {parsed.intro && (
          <p className="text-xs leading-relaxed text-zinc-500 sm:text-sm dark:text-zinc-400">
            {parsed.intro}
          </p>
        )}
      </header>

      {/* Search + Mode Switcher + Expand/Collapse Toolbar */}
      <section className="space-y-2.5 rounded-xl border border-zinc-200/90 bg-white p-3.5 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900/60">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          {/* Search Input with inline Clear & Aa Case Toggle */}
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={activeMeta.placeholder}
              aria-label="搜索速查表内容"
              className={[
                'h-9 w-full rounded-lg border bg-zinc-50 pl-9 text-xs text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:outline-none dark:bg-zinc-950 dark:text-zinc-100',
                hasQuery ? 'pr-16' : 'pr-10',
                compiled.error
                  ? 'border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 dark:border-rose-500/70'
                  : 'border-zinc-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-800 dark:focus:border-indigo-400',
                searchMode === 'regex' ? 'font-mono' : '',
              ].join(' ')}
            />

            <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="清空搜索"
                  title="清空搜索"
                  className="rounded p-1 text-zinc-400 transition-colors hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}

              <button
                type="button"
                disabled={searchMode === 'fuzzy'}
                onClick={() => setCaseSensitive((prev) => !prev)}
                aria-label="区分大小写"
                aria-pressed={searchMode !== 'fuzzy' && caseSensitive}
                title={
                  searchMode === 'fuzzy'
                    ? '模糊查找模式自动忽略大小写'
                    : caseSensitive
                      ? '当前区分大小写（点击关闭）'
                      : '当前忽略大小写（点击开启区分大小写）'
                }
                className={[
                  'inline-flex h-6 items-center justify-center rounded px-1.5 font-mono text-[11px] font-semibold transition-colors',
                  searchMode === 'fuzzy'
                    ? 'cursor-not-allowed text-zinc-300 dark:text-zinc-700'
                    : caseSensitive
                      ? 'bg-indigo-600 text-white shadow-2xs dark:bg-indigo-500'
                      : 'text-zinc-500 hover:bg-zinc-200/80 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100',
                ].join(' ')}
              >
                Aa
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 lg:justify-end">
            {/* Segmented Mode Switcher: Fuzzy / Exact / Regex */}
            <div
              role="radiogroup"
              aria-label="搜索匹配模式"
              className="inline-flex h-9 items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-950"
            >
              {MODE_ORDER.map((mode) => {
                const meta = MODE_META[mode];
                const Icon = meta.icon;
                const active = searchMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    title={meta.description}
                    onClick={() => onSearchModeChange(mode)}
                    className={[
                      'inline-flex h-full items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors',
                      active
                        ? 'bg-zinc-900 text-white shadow-2xs dark:bg-zinc-100 dark:text-zinc-950'
                        : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100',
                    ].join(' ')}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={expandAll}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <ChevronsUpDown className="h-3.5 w-3.5" />
                <span>全部展开</span>
              </button>
              <button
                type="button"
                onClick={collapseAll}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <ChevronsDownUp className="h-3.5 w-3.5" />
                <span>全部折叠</span>
              </button>
            </div>
          </div>
        </div>

        {/* Regex Error Banner */}
        {compiled.error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-300"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="font-mono">正则表达式语法错误：{compiled.error}</span>
          </div>
        )}

        {/* Active Search Status Strip */}
        {hasQuery && !compiled.error && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-2 text-[11px] text-zinc-500 dark:border-zinc-800/80 dark:text-zinc-400">
            <div className="flex flex-wrap items-center gap-2">
              <span>
                匹配{' '}
                <strong className="font-mono text-zinc-800 dark:text-zinc-100">
                  {evaluatedSections.length}
                </strong>{' '}
                / {parsed.sections.length} 个分组
              </span>
              <span aria-hidden="true">·</span>
              <span>
                共{' '}
                <strong className="font-mono text-amber-600 dark:text-amber-400">
                  {totalMatches}
                </strong>{' '}
                处命中
              </span>
              <span aria-hidden="true" className="hidden sm:inline">
                ·
              </span>
              <span className="hidden text-zinc-400 sm:inline dark:text-zinc-500">
                {activeMeta.hint}
                {searchMode !== 'fuzzy' && (caseSensitive ? ' · 区分大小写' : ' · 忽略大小写')}
              </span>
            </div>

            {!highlightEnabled && (
              <div className="flex items-center gap-1.5 text-zinc-400 dark:text-zinc-500">
                <Highlighter className="h-3 w-3" />
                <span>文本高亮已在右上角设置中关闭</span>
                <button
                  type="button"
                  onClick={onToggleHighlight}
                  className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  立即开启
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Collapsible Group Cards */}
      {evaluatedSections.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
          没有匹配 “{query}” 的速查分组
          {searchMode !== 'fuzzy' && (
            <button
              type="button"
              onClick={() => onSearchModeChange('fuzzy')}
              className="ml-2 font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              切换至模糊查找重试
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {evaluatedSections.map(({ section, matchCount, plan }) => {
            const isCollapsed = !compiled.isActive && collapsedIds.has(section.id);
            return (
              <section
                key={section.id}
                className="overflow-hidden rounded-xl border border-zinc-200/90 bg-white shadow-2xs dark:border-zinc-800 dark:bg-zinc-900/55"
              >
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleSection(section.id)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                      <Terminal className="h-3.5 w-3.5" />
                    </span>
                    <h2 className="text-sm font-semibold tracking-tight text-zinc-900 sm:text-base dark:text-zinc-100">
                      <HighlightText
                        text={section.title}
                        plan={plan}
                        enabled={highlightEnabled}
                      />
                    </h2>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {compiled.isActive && matchCount > 0 && (
                      <span className="rounded bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                        {matchCount} 处匹配
                      </span>
                    )}
                    <span className="rounded bg-zinc-100 px-2 py-0.5 font-mono text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                      {section.codeBlockCount} 代码段
                    </span>
                    {isCollapsed ? (
                      <ChevronRight className="h-4 w-4 text-zinc-400" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-zinc-400" />
                    )}
                  </div>
                </button>

                {!isCollapsed && (
                  <div className="border-t border-zinc-100 px-4 py-4 sm:px-5 dark:border-zinc-800/80">
                    <MarkdownRenderer
                      content={section.content}
                      highlightPlan={plan}
                      highlightEnabled={highlightEnabled}
                    />
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
