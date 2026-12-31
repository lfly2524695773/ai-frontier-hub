import { useMemo, useState } from 'react';
import { Cpu, ExternalLink, FolderGit2, Globe, Sparkles } from 'lucide-react';
import { HighlightText } from '../components/HighlightText';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { UnifiedSearchBar } from '../components/UnifiedSearchBar';
import aboutRaw from '../content/about.md?raw';
import type { SearchSettingsProps } from '../types';
import { parseFrontmatter } from '../utils/frontmatter';
import {
  compileSearch,
  evaluateFieldsSearch,
  toSearchableMarkdownText,
} from '../utils/searchMatcher';

const ABOUT_SEARCH_PLACEHOLDERS = {
  fuzzy: '模糊搜索个人简介、技术栈、建站理念或关注方向（支持多词/容错/跳字，如 rag python、static）...',
  exact: '精准匹配连续字面文本（如 Tailwind CSS、BM25、Notebook）...',
  regex: '正则表达式匹配（如 Python|TypeScript、RAG|Agent、scripts/）...',
};

export function AboutPage({
  highlightEnabled,
  onToggleHighlight,
  searchMode,
  onSearchModeChange,
  caseSensitive,
  onToggleCaseSensitive,
  slashShortcutEnabled,
}: SearchSettingsProps) {
  const parsed = useMemo(() => parseFrontmatter(aboutRaw), []);
  const [query, setQuery] = useState('');
  const fm = parsed.frontmatter;

  const displayName = typeof fm.name === 'string' && fm.name ? fm.name : 'AI Engineering Builder';
  const role =
    typeof fm.role === 'string' && fm.role ? fm.role : '计算机科学 · AI 应用与全栈工程方向';
  const domain = typeof fm.domain === 'string' && fm.domain ? fm.domain : 'node.lfly520.top';
  const github =
    typeof fm.github === 'string' && fm.github ? fm.github : 'https://github.com/your-username';
  const stack = useMemo(() => (Array.isArray(fm.stack) ? fm.stack : []), [fm.stack]);

  const compiled = useMemo(
    () => compileSearch(query, searchMode, searchMode === 'fuzzy' ? false : caseSensitive),
    [query, searchMode, caseSensitive],
  );

  const evaluation = useMemo(() => {
    if (compiled.error) {
      return { matched: true, matchCount: 0, plan: null };
    }
    const fields = [
      displayName,
      role,
      domain,
      'Zero-Backend Static Site',
      ...stack,
      toSearchableMarkdownText(parsed.content),
    ];
    return evaluateFieldsSearch(fields, compiled);
  }, [displayName, role, domain, stack, parsed.content, compiled]);

  return (
    <div className="mx-auto max-w-[var(--page-narrow-max-width,56rem)] space-y-5">
      {/* Unified Search Toolbar */}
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
        ariaLabel="搜索关于我页面内容"
        sectionAriaLabel="页面内搜索"
        placeholders={ABOUT_SEARCH_PLACEHOLDERS}
        totalMatches={evaluation.matchCount}
      />

      {/* Minimalist Profile Header Card */}
      <section className="rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-2xs sm:p-7 dark:border-zinc-800 dark:bg-zinc-900/55">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-zinc-900 text-sky-400 shadow-sm dark:bg-zinc-100 dark:text-indigo-600">
              <Cpu className="h-7 w-7" />
            </div>
            <div className="space-y-1">
              <h1 className="text-xl font-bold tracking-tight text-zinc-900 sm:text-2xl dark:text-zinc-50">
                <HighlightText
                  text={displayName}
                  plan={evaluation.plan}
                  enabled={highlightEnabled}
                />
              </h1>
              <p className="text-xs text-zinc-600 sm:text-sm dark:text-zinc-300">
                <HighlightText text={role} plan={evaluation.plan} enabled={highlightEnabled} />
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                <span className="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-2 py-0.5 dark:bg-zinc-800">
                  <Globe className="h-3 w-3 text-indigo-500" />
                  <HighlightText text={domain} plan={evaluation.plan} enabled={highlightEnabled} />
                </span>
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <Sparkles className="h-3 w-3" />
                  <HighlightText
                    text="Zero-Backend Static Site"
                    plan={evaluation.plan}
                    enabled={highlightEnabled}
                  />
                </span>
              </div>
            </div>
          </div>

          <a
            href={github}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex w-fit items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <FolderGit2 className="h-4 w-4" />
            <span>GitHub 主页</span>
            <ExternalLink className="h-3 w-3 opacity-70" />
          </a>
        </div>

        {stack.length > 0 && (
          <div className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800/80">
            <p className="mb-2 font-mono text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
              Core Stack
            </p>
            <div className="flex flex-wrap gap-1.5">
              {stack.map((tech) => (
                <span
                  key={tech}
                  className="rounded-md border border-zinc-200/80 bg-zinc-50 px-2.5 py-0.5 font-mono text-[11px] text-zinc-700 dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-200"
                >
                  <HighlightText text={tech} plan={evaluation.plan} enabled={highlightEnabled} />
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Markdown Body */}
      <article className="rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-2xs sm:p-8 dark:border-zinc-800 dark:bg-zinc-900/55">
        <MarkdownRenderer
          content={parsed.content}
          highlightPlan={evaluation.plan}
          highlightEnabled={highlightEnabled}
        />
      </article>
    </div>
  );
}
