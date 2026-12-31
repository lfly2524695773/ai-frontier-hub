import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  BookOpen,
  Calendar,
  Check,
  Clock,
  Copy,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Tag,
} from 'lucide-react';
import { HighlightText } from '../components/HighlightText';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { NoteToc } from '../components/NoteToc';
import { UnifiedSearchBar } from '../components/UnifiedSearchBar';
import type { NoteDocument, SearchSettingsProps } from '../types';
import {
  estimateReadingMinutes,
  extractNoteFrontmatter,
  parseFrontmatter,
} from '../utils/frontmatter';
import { copyToClipboard } from '../utils/markdownExporter';
import { extractMarkdownHeadings } from '../utils/markdownToc';
import {
  compileSearch,
  evaluateFieldsSearch,
  toSearchableMarkdownText,
} from '../utils/searchMatcher';

const rawNoteModules = import.meta.glob<string>('../content/notes/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const NOTES_LEFT_SIDEBAR_KEY = 'ai_hub_notes_left_sidebar';
const NOTES_RIGHT_TOC_KEY = 'ai_hub_notes_right_toc';

function loadSidebarOpen(key: string): boolean {
  try {
    return localStorage.getItem(key) !== 'false';
  } catch {
    return true;
  }
}

function saveSidebarOpen(key: string, open: boolean): void {
  try {
    localStorage.setItem(key, open ? 'true' : 'false');
  } catch {
    // Ignore storage quota or private-mode exceptions gracefully
  }
}

const NOTES_SEARCH_PLACEHOLDERS = {
  fuzzy: '模糊搜索笔记标题、摘要、标签、正文或代码（支持多词/容错/跳字，如 rope gqa、pydantic）...',
  exact: '精准匹配连续字面文本（如 FlashAttention、GroupedQueryAttention、RMSNorm）...',
  regex: '正则表达式匹配（如 nn\\.[A-Za-z]+、RMSNorm|LayerNorm、def\\s+\\w+）...',
};

function loadAllNotes(): NoteDocument[] {
  const docs: NoteDocument[] = Object.entries(rawNoteModules).map(([filePath, raw]) => {
    const filename = filePath.split('/').pop() ?? filePath;
    const slug = filename.replace(/\.md$/i, '');
    const parsed = parseFrontmatter(raw);
    const frontmatter = extractNoteFrontmatter(parsed.frontmatter, slug);
    return {
      slug,
      frontmatter,
      content: parsed.content,
      readingMinutes: estimateReadingMinutes(parsed.content),
    };
  });

  docs.sort((a, b) => (a.frontmatter.date < b.frontmatter.date ? 1 : -1));
  return docs;
}

export function NotesPage({
  highlightEnabled,
  onToggleHighlight,
  searchMode,
  onSearchModeChange,
  caseSensitive,
  onToggleCaseSensitive,
  slashShortcutEnabled,
}: SearchSettingsProps) {
  const { slug } = useParams<{ slug?: string }>();
  const navigate = useNavigate();

  const notes = useMemo(() => loadAllNotes(), []);
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('全部');
  const [copiedNote, setCopiedNote] = useState(false);
  const [leftOpen, setLeftOpen] = useState<boolean>(() => loadSidebarOpen(NOTES_LEFT_SIDEBAR_KEY));
  const [rightOpen, setRightOpen] = useState<boolean>(() => loadSidebarOpen(NOTES_RIGHT_TOC_KEY));

  useEffect(() => {
    saveSidebarOpen(NOTES_LEFT_SIDEBAR_KEY, leftOpen);
  }, [leftOpen]);

  useEffect(() => {
    saveSidebarOpen(NOTES_RIGHT_TOC_KEY, rightOpen);
  }, [rightOpen]);

  const categories = useMemo(() => {
    const unique = new Set(notes.map((n) => n.frontmatter.category));
    return ['全部', ...Array.from(unique)];
  }, [notes]);

  const compiled = useMemo(
    () => compileSearch(query, searchMode, searchMode === 'fuzzy' ? false : caseSensitive),
    [query, searchMode, caseSensitive],
  );

  const categoryFilteredNotes = useMemo(() => {
    if (activeCategory === '全部') return notes;
    return notes.filter((note) => note.frontmatter.category === activeCategory);
  }, [notes, activeCategory]);

  const evaluatedNotes = useMemo(() => {
    if (compiled.error) {
      return categoryFilteredNotes.map((note) => ({
        note,
        matched: true,
        matchCount: 0,
        plan: null,
      }));
    }

    return categoryFilteredNotes
      .map((note) => {
        const fields = [
          note.frontmatter.title,
          note.frontmatter.category,
          note.frontmatter.date,
          note.frontmatter.summary ?? '',
          ...note.frontmatter.tags,
          toSearchableMarkdownText(note.content),
        ];
        const result = evaluateFieldsSearch(fields, compiled);
        return {
          note,
          ...result,
        };
      })
      .filter((entry) => entry.matched);
  }, [categoryFilteredNotes, compiled]);

  const totalMatches = useMemo(
    () => evaluatedNotes.reduce((sum, entry) => sum + entry.matchCount, 0),
    [evaluatedNotes],
  );

  const activeEntry = useMemo(() => {
    if (slug) {
      const matched = evaluatedNotes.find((entry) => entry.note.slug === slug);
      if (matched) return matched;
    }
    return evaluatedNotes[0] ?? null;
  }, [slug, evaluatedNotes]);

  const activeNote = activeEntry?.note ?? null;
  const activePlan = activeEntry?.plan ?? null;
  const activeMatchCount = activeEntry?.matchCount ?? 0;

  const headingIdPrefix = activeNote ? `note-${activeNote.slug}-` : '';
  const tocHeadings = useMemo(
    () => (activeNote ? extractMarkdownHeadings(activeNote.content, headingIdPrefix) : []),
    [activeNote, headingIdPrefix],
  );
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);

  useEffect(() => {
    if (tocHeadings.length === 0) {
      setActiveHeadingId(null);
      return;
    }

    let rafId: number | null = null;
    const updateActiveHeading = () => {
      rafId = null;
      const docEl = document.documentElement;
      const atBottom =
        window.innerHeight + window.scrollY >= docEl.scrollHeight - 8 && window.scrollY > 0;
      if (atBottom) {
        setActiveHeadingId(tocHeadings[tocHeadings.length - 1].id);
        return;
      }

      const threshold = 128;
      let currentId = tocHeadings[0].id;
      for (const heading of tocHeadings) {
        const el = document.getElementById(heading.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= threshold) {
          currentId = heading.id;
        } else {
          break;
        }
      }
      setActiveHeadingId((prev) => (prev === currentId ? prev : currentId));
    };

    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(updateActiveHeading);
    };

    updateActiveHeading();
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });
    return () => {
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [tocHeadings]);

  const handleSelectHeading = useCallback((id: string) => {
    setActiveHeadingId(id);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleCopyMarkdown = async () => {
    if (!activeNote) return;
    const ok = await copyToClipboard(`# ${activeNote.frontmatter.title}\n\n${activeNote.content}`);
    if (ok) {
      setCopiedNote(true);
      window.setTimeout(() => setCopiedNote(false), 1600);
    }
  };

  const handleResetFilters = () => {
    setQuery('');
    setActiveCategory('全部');
  };

  const hasToc = Boolean(activeNote && tocHeadings.length > 0);

  const gridLayoutClass = useMemo(() => {
    if (hasToc) {
      if (leftOpen && rightOpen) {
        return '@[720px]:grid-cols-[240px_minmax(0,1fr)] @[980px]:grid-cols-[248px_minmax(0,1fr)_216px]';
      }
      if (!leftOpen && rightOpen) {
        return '@[720px]:grid-cols-[40px_minmax(0,1fr)] @[980px]:grid-cols-[40px_minmax(0,1fr)_216px]';
      }
      if (leftOpen && !rightOpen) {
        return '@[720px]:grid-cols-[240px_minmax(0,1fr)] @[980px]:grid-cols-[248px_minmax(0,1fr)_40px]';
      }
      return '@[720px]:grid-cols-[40px_minmax(0,1fr)] @[980px]:grid-cols-[40px_minmax(0,1fr)_40px]';
    }
    return leftOpen
      ? '@[720px]:grid-cols-[260px_minmax(0,1fr)]'
      : '@[720px]:grid-cols-[40px_minmax(0,1fr)]';
  }, [hasToc, leftOpen, rightOpen]);

  const leftExpandedWidthClass = hasToc
    ? '@[720px]:w-[240px] @[980px]:w-[248px]'
    : '@[720px]:w-[260px]';

  return (
    <div className="@container space-y-5">
      <header className="space-y-1">
        <h1 className="text-xl font-bold tracking-tight text-zinc-900 sm:text-2xl dark:text-zinc-50">
          AI 学习笔记
        </h1>
        <p className="text-xs leading-relaxed text-zinc-500 sm:text-sm dark:text-zinc-400">
          编译期自动索引本地 Markdown 技术沉淀，原生支持 KaTeX 数学公式渲染与代码块一键复制。
        </p>
      </header>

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
        ariaLabel="搜索学习笔记内容"
        sectionAriaLabel="笔记搜索与匹配模式"
        placeholders={NOTES_SEARCH_PLACEHOLDERS}
        matchedCount={evaluatedNotes.length}
        totalCount={categoryFilteredNotes.length}
        itemUnit="篇笔记"
        totalMatches={totalMatches}
        actions={
          <div
            role="group"
            aria-label="侧边栏显示开关"
            className="inline-flex h-9 items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-950"
          >
            <button
              type="button"
              onClick={() => setLeftOpen((prev) => !prev)}
              aria-pressed={leftOpen}
              title={leftOpen ? '收起左侧笔记列表' : '展开左侧笔记列表'}
              className={[
                'inline-flex h-full items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors',
                leftOpen
                  ? 'bg-white text-zinc-800 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100',
              ].join(' ')}
            >
              {leftOpen ? (
                <PanelLeftClose className="h-3.5 w-3.5" />
              ) : (
                <PanelLeftOpen className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">列表</span>
            </button>

            {hasToc && (
              <button
                type="button"
                onClick={() => setRightOpen((prev) => !prev)}
                aria-pressed={rightOpen}
                title={rightOpen ? '收起右侧本篇目录' : '展开右侧本篇目录'}
                className={[
                  'hidden h-full items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors @[980px]:inline-flex',
                  rightOpen
                    ? 'bg-white text-zinc-800 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100',
                ].join(' ')}
              >
                {rightOpen ? (
                  <PanelRightClose className="h-3.5 w-3.5" />
                ) : (
                  <PanelRightOpen className="h-3.5 w-3.5" />
                )}
                <span>目录</span>
              </button>
            )}
          </div>
        }
      />

      <div
        className={`grid grid-cols-1 gap-4 transition-[grid-template-columns] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${gridLayoutClass}`}
      >
        {/* Left Collapsible Sidebar: Category Filter & Directory */}
        <aside
          aria-label={leftOpen ? '笔记列表侧边栏' : '笔记列表（已收起）'}
          className="relative min-w-0 overflow-hidden @[720px]:sticky @[720px]:top-20 @[720px]:min-h-[126px] @[720px]:self-start"
        >
          {/* Mobile / Tablet compact expand bar */}
          <div
            aria-hidden={leftOpen}
            inert={leftOpen ? true : undefined}
            className={[
              'grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none @[720px]:hidden',
              leftOpen ? 'pointer-events-none grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100',
            ].join(' ')}
          >
            <div className="overflow-hidden">
              <button
                type="button"
                onClick={() => setLeftOpen(true)}
                aria-expanded={leftOpen}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-zinc-200/90 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 shadow-2xs transition-colors hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-200 dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
              >
                <span className="inline-flex items-center gap-2">
                  <PanelLeftOpen className="h-4 w-4 text-indigo-500" />
                  <span>展开笔记列表</span>
                  <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                    {evaluatedNotes.length} 篇
                  </span>
                </span>
                <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  分类：{activeCategory}
                </span>
              </button>
            </div>
          </div>

          {/* Desktop slim sticky expand rail */}
          <button
            type="button"
            onClick={() => setLeftOpen(true)}
            aria-expanded={leftOpen}
            aria-label="展开笔记列表侧边栏"
            aria-hidden={leftOpen}
            inert={leftOpen ? true : undefined}
            title={`展开笔记列表（${evaluatedNotes.length} 篇）`}
            className={[
              'absolute top-0 left-0 z-10 hidden w-10 flex-col items-center gap-2 rounded-xl border border-zinc-200/90 bg-white/90 py-3 text-zinc-500 shadow-2xs transition-all hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-600 motion-reduce:transition-none @[720px]:flex dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400 dark:hover:border-indigo-500/40 dark:hover:bg-indigo-950/30 dark:hover:text-indigo-300',
              leftOpen
                ? 'pointer-events-none scale-90 opacity-0 duration-150 ease-in'
                : 'pointer-events-auto scale-100 opacity-100 delay-100 duration-200 ease-out',
            ].join(' ')}
          >
            <PanelLeftOpen className="h-4 w-4 shrink-0" />
            <span className="text-[11px] font-medium tracking-widest [writing-mode:vertical-rl]">
              笔记列表
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] leading-none text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
              {evaluatedNotes.length}
            </span>
          </button>

          {/* Expanded panel (fixed desktop width prevents text reflow while grid track animates) */}
          <div
            aria-hidden={!leftOpen}
            inert={!leftOpen ? true : undefined}
            className={[
              'grid transition-[grid-template-rows,opacity,transform] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
              leftOpen
                ? 'pointer-events-auto grid-rows-[1fr] translate-x-0 opacity-100 delay-75 duration-300'
                : 'pointer-events-none grid-rows-[0fr] opacity-0 duration-200 @[720px]:-translate-x-3',
            ].join(' ')}
          >
            <div className="overflow-hidden">
              <div
                className={`space-y-3 pb-0.5 @[720px]:max-h-[calc(100vh-6.5rem)] @[720px]:overflow-y-auto ${leftExpandedWidthClass}`}
              >
                <div className="rounded-xl border border-zinc-200/90 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
                  <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-zinc-100 pb-2 dark:border-zinc-800/80">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                      <BookOpen className="h-3.5 w-3.5 text-indigo-500" />
                      <span>笔记列表</span>
                    </span>
                    <div className="flex items-center gap-1">
                      <span className="font-mono text-[10px] text-zinc-400 dark:text-zinc-500">
                        {evaluatedNotes.length} 篇
                      </span>
                      <button
                        type="button"
                        onClick={() => setLeftOpen(false)}
                        aria-label="收起笔记列表侧边栏"
                        title="收起笔记列表"
                        className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                      >
                        <PanelLeftClose className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {categories.map((cat) => {
                      const selected = activeCategory === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setActiveCategory(cat)}
                          className={[
                            'rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors',
                            selected
                              ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                              : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700',
                          ].join(' ')}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <nav aria-label="笔记目录" className="space-y-2">
                  {evaluatedNotes.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-zinc-300 p-4 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
                      未找到匹配的笔记
                    </div>
                  ) : (
                    evaluatedNotes.map(({ note, plan, matchCount }) => {
                      const isSelected = activeNote?.slug === note.slug;
                      return (
                        <button
                          key={note.slug}
                          type="button"
                          onClick={() => {
                            navigate(`/notes/${note.slug}`);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className={[
                            'w-full rounded-xl border p-3 text-left transition-all',
                            isSelected
                              ? 'border-indigo-500/60 bg-indigo-50/60 shadow-2xs dark:border-indigo-400/50 dark:bg-indigo-950/30'
                              : 'border-zinc-200/80 bg-white hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-zinc-700',
                          ].join(' ')}
                        >
                          <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                              <HighlightText
                                text={note.frontmatter.category}
                                plan={plan}
                                enabled={highlightEnabled}
                              />
                            </span>
                            <div className="flex items-center gap-1.5">
                              {compiled.isActive && matchCount > 0 && (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                  {matchCount} 处
                                </span>
                              )}
                              <span className="font-mono text-zinc-400">
                                <HighlightText
                                  text={note.frontmatter.date}
                                  plan={plan}
                                  enabled={highlightEnabled}
                                />
                              </span>
                            </div>
                          </div>
                          <h2 className="line-clamp-2 text-xs leading-snug font-semibold text-zinc-900 dark:text-zinc-100">
                            <HighlightText
                              text={note.frontmatter.title}
                              plan={plan}
                              enabled={highlightEnabled}
                            />
                          </h2>
                          <div className="mt-2 flex flex-wrap gap-1">
                            {note.frontmatter.tags.slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400"
                              >
                                #
                                <HighlightText text={tag} plan={plan} enabled={highlightEnabled} />
                              </span>
                            ))}
                          </div>
                        </button>
                      );
                    })
                  )}
                </nav>
              </div>
            </div>
          </div>
        </aside>

        {/* Right Reader Pane */}
        <article className="min-w-0 rounded-2xl border border-zinc-200/90 bg-white p-5 shadow-2xs sm:p-7 dark:border-zinc-800 dark:bg-zinc-900/55">
          {activeNote ? (
            <>
              <header className="mb-6 space-y-3 border-b border-zinc-200/80 pb-5 dark:border-zinc-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                      <BookOpen className="h-3 w-3" />
                      <HighlightText
                        text={activeNote.frontmatter.category}
                        plan={activePlan}
                        enabled={highlightEnabled}
                      />
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                      <Calendar className="h-3 w-3" />
                      <HighlightText
                        text={activeNote.frontmatter.date}
                        plan={activePlan}
                        enabled={highlightEnabled}
                      />
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                      <Clock className="h-3 w-3" />
                      约 {activeNote.readingMinutes} 分钟阅读
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {compiled.isActive && activeMatchCount > 0 && (
                      <span className="rounded bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                        {activeMatchCount} 处匹配
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleCopyMarkdown}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    >
                      {copiedNote ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-500" />
                          <span className="text-emerald-600 dark:text-emerald-400">已复制原文</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>复制 MD</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <h2 className="text-xl font-bold tracking-tight text-zinc-900 sm:text-2xl dark:text-zinc-50">
                  <HighlightText
                    text={activeNote.frontmatter.title}
                    plan={activePlan}
                    enabled={highlightEnabled}
                  />
                </h2>

                {activeNote.frontmatter.summary && (
                  <p className="text-xs leading-relaxed text-zinc-600 sm:text-sm dark:text-zinc-400">
                    <HighlightText
                      text={activeNote.frontmatter.summary}
                      plan={activePlan}
                      enabled={highlightEnabled}
                    />
                  </p>
                )}

                {activeNote.frontmatter.tags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <Tag className="h-3.5 w-3.5 text-zinc-400" />
                    {activeNote.frontmatter.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md bg-zinc-100 px-2 py-0.5 font-mono text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                      >
                        <HighlightText text={tag} plan={activePlan} enabled={highlightEnabled} />
                      </span>
                    ))}
                  </div>
                )}
              </header>

              <NoteToc
                key={`inline-${activeNote.slug}`}
                headings={tocHeadings}
                activeId={activeHeadingId}
                onSelectHeading={handleSelectHeading}
                variant="inline"
              />

              <MarkdownRenderer
                content={activeNote.content}
                highlightPlan={activePlan}
                highlightEnabled={highlightEnabled}
                headingIdPrefix={headingIdPrefix}
              />
            </>
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
                {query.trim()
                  ? `没有匹配 “${query.trim()}” 的学习笔记`
                  : '暂无笔记内容'}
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
                {(query.trim() || activeCategory !== '全部') && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>重置筛选</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </article>

        {/* Right Sticky Collapsible TOC Sidebar (Desktop xl+) */}
        {activeNote && (
          <NoteToc
            headings={tocHeadings}
            activeId={activeHeadingId}
            onSelectHeading={handleSelectHeading}
            variant="sidebar"
            collapsed={!rightOpen}
            onToggleCollapse={() => setRightOpen((prev) => !prev)}
          />
        )}
      </div>
    </div>
  );
}
