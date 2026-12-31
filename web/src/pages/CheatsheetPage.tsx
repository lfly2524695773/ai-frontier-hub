import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Terminal,
} from 'lucide-react';
import { HighlightText } from '../components/HighlightText';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { UnifiedSearchBar } from '../components/UnifiedSearchBar';
import cheatsheetRaw from '../content/cheatsheet.md?raw';
import type { SearchSettingsProps } from '../types';
import { parseCheatsheetSections } from '../utils/frontmatter';
import { compileSearch, evaluateSectionSearch } from '../utils/searchMatcher';

const CHEATSHEET_SEARCH_PLACEHOLDERS = {
  fuzzy: '模糊搜索命令、模型或参数（支持多词/容错/跳字，如 uv lock、g35、crontab）...',
  exact: '精准匹配连续字面文本（如 gemini-3.5-flash-lite、git reset --soft）...',
  regex: '正则表达式匹配（如 git\\s+\\w+、gemini-[\\d.]+、--[a-z-]+）...',
};

export function CheatsheetPage({
  highlightEnabled,
  onToggleHighlight,
  searchMode,
  onSearchModeChange,
  caseSensitive,
  onToggleCaseSensitive,
  slashShortcutEnabled,
}: SearchSettingsProps) {
  const parsed = useMemo(() => parseCheatsheetSections(cheatsheetRaw), []);
  const [query, setQuery] = useState('');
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

      {/* Unified Search + Mode Switcher + Expand/Collapse Toolbar */}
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
        ariaLabel="搜索速查表内容"
        sectionAriaLabel="速查表搜索与折叠控制"
        placeholders={CHEATSHEET_SEARCH_PLACEHOLDERS}
        matchedCount={evaluatedSections.length}
        totalCount={parsed.sections.length}
        itemUnit="个分组"
        totalMatches={totalMatches}
        actions={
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
        }
      />

      {/* Collapsible Group Cards */}
      {evaluatedSections.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
          没有匹配 “{query.trim()}” 的速查分组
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
                  <div className="flex min-w-0 items-center gap-2.5">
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
