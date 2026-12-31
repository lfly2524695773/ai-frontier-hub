import { useState } from 'react';
import {
  ChevronRight,
  ListTree,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react';
import type { TocHeading } from '../utils/markdownToc';

interface NoteTocProps {
  headings: TocHeading[];
  activeId: string | null;
  onSelectHeading: (id: string) => void;
  variant: 'sidebar' | 'inline';
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

function getIndentClass(level: TocHeading['level']): string {
  if (level === 3) return 'pl-5';
  if (level === 4) return 'pl-7';
  return 'pl-3';
}

export function NoteToc({
  headings,
  activeId,
  onSelectHeading,
  variant,
  collapsed = false,
  onToggleCollapse,
}: NoteTocProps) {
  const [inlineOpen, setInlineOpen] = useState(false);

  if (headings.length === 0) return null;

  if (variant === 'inline') {
    return (
      <div className="mb-5 rounded-xl border border-zinc-200/80 bg-zinc-50/70 @[980px]:hidden dark:border-zinc-800 dark:bg-zinc-950/50">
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
          <ChevronRight
            className={[
              'h-3.5 w-3.5 text-zinc-400 transition-transform duration-200 ease-out',
              inlineOpen ? 'rotate-90' : 'rotate-0',
            ].join(' ')}
          />
        </button>

        <div
          className={[
            'grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
            inlineOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
          ].join(' ')}
          aria-hidden={!inlineOpen}
          inert={!inlineOpen ? true : undefined}
        >
          <div className="overflow-hidden">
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
          </div>
        </div>
      </div>
    );
  }

  return (
    <aside
      aria-label={collapsed ? '本篇目录大纲（已收起）' : '本篇目录大纲'}
      className="relative hidden min-w-0 overflow-hidden @[980px]:sticky @[980px]:top-20 @[980px]:block @[980px]:min-h-[126px] @[980px]:self-start"
    >
      {/* Collapsed slim sticky expand rail */}
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-expanded={!collapsed}
        aria-label="展开本篇目录侧边栏"
        aria-hidden={!collapsed}
        inert={!collapsed ? true : undefined}
        title={`展开本篇目录（${headings.length} 节）`}
        className={[
          'absolute top-0 right-0 z-10 flex w-10 flex-col items-center gap-2 rounded-xl border border-zinc-200/90 bg-white/90 py-3 text-zinc-500 shadow-2xs transition-all hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-600 motion-reduce:transition-none dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400 dark:hover:border-indigo-500/40 dark:hover:bg-indigo-950/30 dark:hover:text-indigo-300',
          collapsed
            ? 'pointer-events-auto scale-100 opacity-100 delay-100 duration-200 ease-out'
            : 'pointer-events-none scale-90 opacity-0 duration-150 ease-in',
        ].join(' ')}
      >
        <PanelRightOpen className="h-4 w-4 shrink-0" />
        <span className="text-[11px] font-medium tracking-widest [writing-mode:vertical-rl]">
          本篇目录
        </span>
        <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] leading-none text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
          {headings.length}
        </span>
      </button>

      {/* Expanded TOC card (fixed width prevents text reflow while grid track animates) */}
      <div
        aria-hidden={collapsed}
        inert={collapsed ? true : undefined}
        className={[
          'grid transition-[grid-template-rows,opacity,transform] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
          collapsed
            ? 'pointer-events-none grid-rows-[0fr] translate-x-3 opacity-0 duration-200'
            : 'pointer-events-auto grid-rows-[1fr] translate-x-0 opacity-100 delay-75 duration-300',
        ].join(' ')}
      >
        <div className="flex justify-end overflow-hidden">
          <div className="max-h-[calc(100vh-7rem)] w-[216px] shrink-0 overflow-y-auto rounded-xl border border-zinc-200/90 bg-white/90 p-3.5 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900/55">
            <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-zinc-100 pb-2 dark:border-zinc-800/80">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                <ListTree className="h-3.5 w-3.5 text-indigo-500" />
                <span>本篇目录</span>
              </span>
              <div className="flex items-center gap-1">
                <span className="font-mono text-[10px] text-zinc-400 dark:text-zinc-500">
                  {headings.length} 节
                </span>
                {onToggleCollapse && (
                  <button
                    type="button"
                    onClick={onToggleCollapse}
                    aria-label="收起本篇目录侧边栏"
                    title="收起本篇目录"
                    className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <PanelRightClose className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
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
        </div>
      </div>
    </aside>
  );
}
