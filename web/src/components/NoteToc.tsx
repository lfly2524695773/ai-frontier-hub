import { useState } from 'react';
import { ChevronDown, ChevronRight, ListTree } from 'lucide-react';
import type { TocHeading } from '../utils/markdownToc';

interface NoteTocProps {
  headings: TocHeading[];
  activeId: string | null;
  onSelectHeading: (id: string) => void;
  variant: 'sidebar' | 'inline';
}

function getIndentClass(level: TocHeading['level']): string {
  if (level === 3) return 'pl-5';
  if (level === 4) return 'pl-7';
  return 'pl-3';
}

export function NoteToc({ headings, activeId, onSelectHeading, variant }: NoteTocProps) {
  const [inlineOpen, setInlineOpen] = useState(false);

  if (headings.length === 0) return null;

  if (variant === 'inline') {
    return (
      <div className="mb-5 rounded-xl border border-zinc-200/80 bg-zinc-50/70 xl:hidden dark:border-zinc-800 dark:bg-zinc-950/50">
        <button
          type="button"
          aria-expanded={inlineOpen}
          onClick={() => setInlineOpen((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-zinc-700 transition-colors hover:text-zinc-900 dark:text-zinc-200 dark:hover:text-zinc-50"
        >
          <span className="inline-flex items-center gap-1.5">
            <ListTree className="h-3.5 w-3.5 text-indigo-500" />
            <span>本篇目录</span>
            <span className="rounded bg-zinc-200/80 px-1.5 py-0.2 font-mono text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
              {headings.length} 节
            </span>
          </span>
          {inlineOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
          )}
        </button>

        {inlineOpen && (
          <nav
            aria-label="本篇目录"
            className="border-t border-zinc-200/70 px-3 py-2.5 dark:border-zinc-800/80"
          >
            <ul className="space-y-1 border-l border-zinc-200 dark:border-zinc-800">
              {headings.map((heading) => {
                const isActive = activeId === heading.id;
                return (
                  <li key={heading.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectHeading(heading.id);
                        setInlineOpen(false);
                      }}
                      className={[
                        '-ml-px block w-full border-l-2 py-1 pr-2 text-left text-xs leading-snug transition-colors',
                        getIndentClass(heading.level),
                        isActive
                          ? 'border-indigo-500 font-medium text-indigo-600 dark:border-indigo-400 dark:text-indigo-300'
                          : 'border-transparent text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100',
                      ].join(' ')}
                    >
                      {heading.text}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        )}
      </div>
    );
  }

  return (
    <aside
      aria-label="本篇目录大纲"
      className="hidden xl:sticky xl:top-20 xl:block xl:self-start"
    >
      <div className="max-h-[calc(100vh-7rem)] overflow-y-auto rounded-xl border border-zinc-200/90 bg-white/90 p-3.5 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900/55">
        <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-zinc-100 pb-2 dark:border-zinc-800/80">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100">
            <ListTree className="h-3.5 w-3.5 text-indigo-500" />
            <span>本篇目录</span>
          </span>
          <span className="font-mono text-[10px] text-zinc-400 dark:text-zinc-500">
            {headings.length} 节
          </span>
        </div>

        <nav aria-label="章节导航">
          <ul className="space-y-1 border-l border-zinc-200 dark:border-zinc-800">
            {headings.map((heading) => {
              const isActive = activeId === heading.id;
              return (
                <li key={heading.id}>
                  <button
                    type="button"
                    onClick={() => onSelectHeading(heading.id)}
                    aria-current={isActive ? 'location' : undefined}
                    className={[
                      '-ml-px block w-full border-l-2 py-1 pr-1.5 text-left text-xs leading-snug transition-colors',
                      getIndentClass(heading.level),
                      isActive
                        ? 'border-indigo-500 font-medium text-indigo-600 dark:border-indigo-400 dark:text-indigo-300'
                        : 'border-transparent text-zinc-500 hover:border-zinc-300 hover:text-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100',
                    ].join(' ')}
                  >
                    <span className="line-clamp-2">{heading.text}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </aside>
  );
}
