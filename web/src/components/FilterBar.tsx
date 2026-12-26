import { Calendar, CheckCheck, Eye, EyeOff, Search, Tag, X } from 'lucide-react';
import type { CategoryFilter, DateRangeFilter, FeedCategory } from '../types';
import { CATEGORY_META } from '../utils/markdownExporter';

interface FilterBarProps {
  query: string;
  onQueryChange: (val: string) => void;
  category: CategoryFilter;
  onCategoryChange: (cat: CategoryFilter) => void;
  categoryCounts: Record<CategoryFilter, number>;
  dateFilter: DateRangeFilter;
  onDateFilterChange: (val: DateRangeFilter) => void;
  availableDates: string[];
  activeTag: string | null;
  onClearTag: () => void;
  hideRead: boolean;
  onToggleHideRead: () => void;
  onMarkVisibleRead: () => void;
  visibleUnreadCount: number;
}

const CATEGORY_TABS: Array<{ key: CategoryFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'paper', label: CATEGORY_META.paper.shortLabel },
  { key: 'release', label: CATEGORY_META.release.shortLabel },
  { key: 'opensource', label: CATEGORY_META.opensource.shortLabel },
  { key: 'engineering', label: CATEGORY_META.engineering.shortLabel },
];

export function FilterBar({
  query,
  onQueryChange,
  category,
  onCategoryChange,
  categoryCounts,
  dateFilter,
  onDateFilterChange,
  availableDates,
  activeTag,
  onClearTag,
  hideRead,
  onToggleHideRead,
  onMarkVisibleRead,
  visibleUnreadCount,
}: FilterBarProps) {
  return (
    <section
      aria-label="筛选与搜索"
      className="space-y-3 rounded-xl border border-zinc-200/90 bg-white p-3.5 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900/60"
    >
      {/* Row 1: Search + Date + Read Controls */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="搜索标题、核心要点、技术标签或来源..."
            className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 pr-8 pl-9 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-indigo-400"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              aria-label="清空搜索"
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-400" />
            <select
              aria-label="日期筛选"
              value={dateFilter}
              onChange={(e) => onDateFilterChange(e.target.value)}
              className="h-9 rounded-lg border border-zinc-200 bg-zinc-50 pr-7 pl-8 font-mono text-xs text-zinc-700 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200"
            >
              <option value="all">全部日期</option>
              <option value="today">今天</option>
              <option value="3d">近 3 天</option>
              <option value="7d">近 7 天</option>
              <option value="30d">近 30 天</option>
              {availableDates.length > 0 && (
                <optgroup label="按具体发布日期">
                  {availableDates.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <button
            type="button"
            onClick={onToggleHideRead}
            className={[
              'inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors',
              hideRead
                ? 'border-indigo-500/40 bg-indigo-50 text-indigo-700 dark:border-indigo-400/40 dark:bg-indigo-500/15 dark:text-indigo-300'
                : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800',
            ].join(' ')}
          >
            {hideRead ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            <span>{hideRead ? '已隐藏已读' : '隐藏已读'}</span>
          </button>

          {visibleUnreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkVisibleRead}
              title="将当前筛选结果全部标为已读"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">全部标为已读</span>
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Category Tabs + Active Tag Pill */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div role="tablist" aria-label="内容分类" className="flex flex-wrap items-center gap-1.5">
          {CATEGORY_TABS.map((tab) => {
            const isActive = category === tab.key;
            const dotClass =
              tab.key !== 'all' ? CATEGORY_META[tab.key as FeedCategory].dotClass : 'bg-zinc-400';
            return (
              <button
                key={tab.key}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => onCategoryChange(tab.key)}
                className={[
                  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
                  isActive
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'bg-zinc-100/80 text-zinc-600 hover:bg-zinc-200/70 dark:bg-zinc-800/70 dark:text-zinc-300 dark:hover:bg-zinc-800',
                ].join(' ')}
              >
                {tab.key !== 'all' && <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />}
                <span>{tab.label}</span>
                <span
                  className={[
                    'font-mono text-[10px]',
                    isActive
                      ? 'text-zinc-300 dark:text-zinc-600'
                      : 'text-zinc-400 dark:text-zinc-500',
                  ].join(' ')}
                >
                  {categoryCounts[tab.key]}
                </span>
              </button>
            );
          })}
        </div>

        {activeTag && (
          <button
            type="button"
            onClick={onClearTag}
            className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-500/20 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-400/30"
          >
            <Tag className="h-3 w-3" />
            <span>#{activeTag}</span>
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
    </section>
  );
}
