import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import cheatsheetRaw from '../content/cheatsheet.md?raw';
import { parseCheatsheetSections } from '../utils/frontmatter';

export function CheatsheetPage() {
  const parsed = useMemo(() => parseCheatsheetSections(cheatsheetRaw), []);
  const [query, setQuery] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return parsed.sections;
    return parsed.sections.filter(
      (sec) => sec.title.toLowerCase().includes(q) || sec.content.toLowerCase().includes(q),
    );
  }, [parsed.sections, query]);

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

      {/* Search + Expand/Collapse Toolbar */}
      <section className="flex flex-col gap-2.5 rounded-xl border border-zinc-200/90 bg-white p-3.5 sm:flex-row sm:items-center dark:border-zinc-800 dark:bg-zinc-900/60">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="快速搜索命令、模型名或参数（如 uv、rebase、gemini-3.5-flash-lite、crontab）..."
            className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 pr-8 pl-9 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清空搜索"
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-800"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={expandAll}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ChevronsUpDown className="h-3.5 w-3.5" />
            <span>全部展开</span>
          </button>
          <button
            type="button"
            onClick={collapseAll}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ChevronsDownUp className="h-3.5 w-3.5" />
            <span>全部折叠</span>
          </button>
        </div>
      </section>

      {/* Collapsible Group Cards */}
      {filteredSections.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
          没有匹配 “{query}” 的速查分组
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredSections.map((section) => {
            const isCollapsed = !query.trim() && collapsedIds.has(section.id);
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
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                      <Terminal className="h-3.5 w-3.5" />
                    </span>
                    <h2 className="text-sm font-semibold tracking-tight text-zinc-900 sm:text-base dark:text-zinc-100">
                      {section.title}
                    </h2>
                  </div>

                  <div className="flex items-center gap-2">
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
                    <MarkdownRenderer content={section.content} />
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
