import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Highlighter, Regex, Search, Sparkles, Target, X } from 'lucide-react';
import type { SearchMode, SearchSettingsProps } from '../types';
import type { CompiledSearch } from '../utils/searchMatcher';

export interface SearchModePlaceholders {
  fuzzy: string;
  exact: string;
  regex: string;
}

export interface UnifiedSearchBarProps extends SearchSettingsProps {
  query: string;
  onQueryChange: (val: string) => void;
  compiled: CompiledSearch;
  ariaLabel?: string;
  sectionAriaLabel?: string;
  placeholders?: Partial<SearchModePlaceholders>;
  /** Extra controls placed to the right of the mode switcher (e.g. Expand/Collapse) */
  actions?: ReactNode;
  /** Multi-item match statistics */
  matchedCount?: number;
  totalCount?: number;
  itemUnit?: string;
  /** Total highlight hits across matched items or current page */
  totalMatches?: number;
  /** Optional extra filter rows rendered inside the same card container */
  children?: ReactNode;
}

const DEFAULT_PLACEHOLDERS: SearchModePlaceholders = {
  fuzzy: '模糊搜索关键词（支持多词空格、拼写容错与跳字匹配）...',
  exact: '精准匹配连续字面文本（可点击右侧 Aa 区分大小写）...',
  regex: '正则表达式匹配（JavaScript RegExp 语法，支持右侧 Aa 区分大小写）...',
};

const MODE_META: Record<
  SearchMode,
  {
    label: string;
    description: string;
    hint: string;
    icon: typeof Sparkles;
  }
> = {
  fuzzy: {
    label: '模糊',
    description: '模糊查找：忽略大小写，支持空格多词、拼写容错与跳字匹配',
    hint: '模糊查找（支持多词空格、拼写容错与跳字匹配）',
    icon: Sparkles,
  },
  exact: {
    label: '精准',
    description: '精准匹配：严格按完整连续字面文本匹配，可切换右侧 Aa 区分大小写',
    hint: '精准匹配（连续字面匹配）',
    icon: Target,
  },
  regex: {
    label: '正则',
    description: '正则表达式：使用 JavaScript RegExp 语法匹配，可切换右侧 Aa 区分大小写',
    hint: '正则表达式匹配',
    icon: Regex,
  },
};

const MODE_ORDER: SearchMode[] = ['fuzzy', 'exact', 'regex'];

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

export function UnifiedSearchBar({
  query,
  onQueryChange,
  searchMode,
  onSearchModeChange,
  caseSensitive,
  onToggleCaseSensitive,
  highlightEnabled,
  onToggleHighlight,
  slashShortcutEnabled,
  compiled,
  ariaLabel = '搜索内容',
  sectionAriaLabel = '搜索与筛选',
  placeholders,
  actions,
  matchedCount,
  totalCount,
  itemUnit = '项',
  totalMatches = 0,
  children,
}: UnifiedSearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!slashShortcutEnabled) return;

    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== '/' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing
      ) {
        return;
      }
      if (isEditableElement(event.target)) return;

      const input = inputRef.current;
      if (!input || document.activeElement === input) return;

      event.preventDefault();
      const rect = input.getBoundingClientRect();
      if (rect.top < 64 || rect.bottom > window.innerHeight) {
        input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      input.focus({ preventScroll: true });
      if (input.value) {
        input.select();
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [slashShortcutEnabled]);

  const activeMeta = MODE_META[searchMode];
  const placeholder = placeholders?.[searchMode] ?? DEFAULT_PLACEHOLDERS[searchMode];
  const hasQuery = query.trim().length > 0;
  const hasListCounts = matchedCount !== undefined && totalCount !== undefined;
  const showSlashHint = slashShortcutEnabled && !hasQuery && !isFocused;

  return (
    <section
      aria-label={sectionAriaLabel}
      className="space-y-3 rounded-xl border border-zinc-200/90 bg-white p-3.5 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900/60"
    >
      {/* Search Row: Input + Clear + Aa + Mode Switcher + Optional Actions */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                if (query) {
                  onQueryChange('');
                } else {
                  inputRef.current?.blur();
                }
              }
            }}
            placeholder={placeholder}
            aria-label={ariaLabel}
            aria-keyshortcuts={slashShortcutEnabled ? '/' : undefined}
            className={[
              'h-9 w-full rounded-lg border bg-zinc-50 pl-9 text-xs text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:outline-none dark:bg-zinc-950 dark:text-zinc-100',
              hasQuery ? 'pr-16' : showSlashHint ? 'pr-10 sm:pr-16' : 'pr-10',
              compiled.error
                ? 'border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 dark:border-rose-500/70'
                : 'border-zinc-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-800 dark:focus:border-indigo-400',
              searchMode === 'regex' ? 'font-mono' : '',
            ].join(' ')}
          />

          <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
            {showSlashHint && (
              <kbd
                aria-hidden="true"
                title="按 / 键快速聚焦搜索"
                className="pointer-events-none hidden h-5 min-w-5 items-center justify-center rounded border border-zinc-200/90 bg-white px-1 font-mono text-[10px] font-medium text-zinc-400 shadow-2xs sm:inline-flex dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-500"
              >
                /
              </kbd>
            )}

            {query && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                aria-label="清空搜索"
                title="清空搜索 (Esc)"
                className="rounded p-1 text-zinc-400 transition-colors hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="button"
              disabled={searchMode === 'fuzzy'}
              onClick={onToggleCaseSensitive}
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

          {actions}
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
            {hasListCounts ? (
              <>
                <span>
                  匹配{' '}
                  <strong className="font-mono text-zinc-800 dark:text-zinc-100">
                    {matchedCount}
                  </strong>{' '}
                  / {totalCount} {itemUnit}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  共{' '}
                  <strong className="font-mono text-amber-600 dark:text-amber-400">
                    {totalMatches}
                  </strong>{' '}
                  处命中
                </span>
              </>
            ) : totalMatches > 0 ? (
              <span>
                当前页面共{' '}
                <strong className="font-mono text-amber-600 dark:text-amber-400">
                  {totalMatches}
                </strong>{' '}
                处命中
              </span>
            ) : (
              <span className="flex flex-wrap items-center gap-1.5 text-zinc-600 dark:text-zinc-300">
                <span>当前页面未找到匹配 “{query.trim()}” 的内容</span>
                {searchMode !== 'fuzzy' && (
                  <button
                    type="button"
                    onClick={() => onSearchModeChange('fuzzy')}
                    className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    切换至模糊查找重试
                  </button>
                )}
              </span>
            )}

            <span aria-hidden="true" className="hidden sm:inline">
              ·
            </span>
            <span className="hidden text-zinc-400 sm:inline dark:text-zinc-500">
              {activeMeta.hint}
              {searchMode !== 'fuzzy' && (caseSensitive ? ' · 区分大小写' : ' · 忽略大小写')}
            </span>
          </div>

          {highlightEnabled ? (
            <button
              type="button"
              onClick={onToggleHighlight}
              title="点击关闭搜索结果文本高亮"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <Highlighter className="h-3 w-3 text-amber-500" />
              <span>高亮已开启</span>
            </button>
          ) : (
            <div className="flex items-center gap-1.5 text-zinc-400 dark:text-zinc-500">
              <Highlighter className="h-3 w-3" />
              <span>文本高亮已关闭</span>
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

      {/* Optional Extra Filter Row(s) */}
      {children}
    </section>
  );
}
