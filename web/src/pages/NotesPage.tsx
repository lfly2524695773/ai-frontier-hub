import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BookOpen, Calendar, Check, Clock, Copy, RotateCcw, Tag } from 'lucide-react';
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

  return (
    <div className="space-y-5">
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
      />

      <div
        className={[
          'grid grid-cols-1 gap-5',
          tocHeadings.length > 0
            ? 'lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[248px_minmax(0,1fr)_216px]'
            : 'lg:grid-cols-[290px_minmax(0,1fr)]',
        ].join(' ')}
      >
        {/* Left Sidebar: Category Filter & Directory */}
        <aside className="space-y-3 lg:sticky lg:top-20 lg:self-start">
          <div className="rounded-xl border border-zinc-200/90 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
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

        {/* Right Sticky TOC Sidebar (Desktop xl+) */}
        {activeNote && (
          <NoteToc
            headings={tocHeadings}
            activeId={activeHeadingId}
            onSelectHeading={handleSelectHeading}
            variant="sidebar"
          />
        )}
      </div>
    </div>
  );
}
