import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BookOpen, Calendar, Check, Clock, Copy, Search, Tag } from 'lucide-react';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import type { NoteDocument } from '../types';
import {
  estimateReadingMinutes,
  extractNoteFrontmatter,
  parseFrontmatter,
} from '../utils/frontmatter';
import { copyToClipboard } from '../utils/markdownExporter';

const rawNoteModules = import.meta.glob<string>('../content/notes/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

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

export function NotesPage() {
  const { slug } = useParams<{ slug?: string }>();
  const navigate = useNavigate();

  const notes = useMemo(() => loadAllNotes(), []);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('全部');
  const [copiedNote, setCopiedNote] = useState(false);

  const categories = useMemo(() => {
    const unique = new Set(notes.map((n) => n.frontmatter.category));
    return ['全部', ...Array.from(unique)];
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((note) => {
      if (activeCategory !== '全部' && note.frontmatter.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        note.frontmatter.title,
        note.frontmatter.category,
        note.frontmatter.summary ?? '',
        ...note.frontmatter.tags,
        note.content,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [notes, search, activeCategory]);

  const activeNote = useMemo(() => {
    if (slug) {
      const matched = notes.find((n) => n.slug === slug);
      if (matched) return matched;
    }
    return filteredNotes[0] ?? notes[0] ?? null;
  }, [slug, notes, filteredNotes]);

  const handleCopyMarkdown = async () => {
    if (!activeNote) return;
    const ok = await copyToClipboard(`# ${activeNote.frontmatter.title}\n\n${activeNote.content}`);
    if (ok) {
      setCopiedNote(true);
      window.setTimeout(() => setCopiedNote(false), 1600);
    }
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

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[290px_minmax(0,1fr)]">
        {/* Left Sidebar: Directory & Category Filter */}
        <aside className="space-y-3 lg:sticky lg:top-20 lg:self-start">
          <div className="space-y-2.5 rounded-xl border border-zinc-200/90 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="检索笔记标题或内容..."
                className="h-8 w-full rounded-lg border border-zinc-200 bg-zinc-50 pr-2.5 pl-8 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
              />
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
            {filteredNotes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-300 p-4 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
                未找到匹配的笔记
              </div>
            ) : (
              filteredNotes.map((note) => {
                const isSelected = activeNote?.slug === note.slug;
                return (
                  <button
                    key={note.slug}
                    type="button"
                    onClick={() => navigate(`/notes/${note.slug}`)}
                    className={[
                      'w-full rounded-xl border p-3 text-left transition-all',
                      isSelected
                        ? 'border-indigo-500/60 bg-indigo-50/60 shadow-2xs dark:border-indigo-400/50 dark:bg-indigo-950/30'
                        : 'border-zinc-200/80 bg-white hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-zinc-700',
                    ].join(' ')}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-[10px]">
                      <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                        {note.frontmatter.category}
                      </span>
                      <span className="font-mono text-zinc-400">{note.frontmatter.date}</span>
                    </div>
                    <h2 className="line-clamp-2 text-xs leading-snug font-semibold text-zinc-900 dark:text-zinc-100">
                      {note.frontmatter.title}
                    </h2>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {note.frontmatter.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400"
                        >
                          #{tag}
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
                      {activeNote.frontmatter.category}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                      <Calendar className="h-3 w-3" />
                      {activeNote.frontmatter.date}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                      <Clock className="h-3 w-3" />
                      约 {activeNote.readingMinutes} 分钟阅读
                    </span>
                  </div>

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

                <h2 className="text-xl font-bold tracking-tight text-zinc-900 sm:text-2xl dark:text-zinc-50">
                  {activeNote.frontmatter.title}
                </h2>

                {activeNote.frontmatter.summary && (
                  <p className="text-xs leading-relaxed text-zinc-600 sm:text-sm dark:text-zinc-400">
                    {activeNote.frontmatter.summary}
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
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </header>

              <MarkdownRenderer content={activeNote.content} />
            </>
          ) : (
            <p className="py-10 text-center text-sm text-zinc-500">暂无笔记内容</p>
          )}
        </article>
      </div>
    </div>
  );
}
