import { Calendar, CheckCheck, Eye, EyeOff, Tag, X } from 'lucide-react';
import type { CategoryFilter, DateRangeFilter, FeedCategory, SearchSettingsProps } from '../types';
import { CATEGORY_META } from '../utils/markdownExporter';
import type { CompiledSearch } from '../utils/searchMatcher';
import { UnifiedSearchBar } from './UnifiedSearchBar';

interface FilterBarProps extends SearchSettingsProps {
  query: string;
  onQueryChange: (val: string) => void;
  compiled: CompiledSearch;
  matchedCount: number;
  totalCount: number;
  totalMatches: number;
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

const FEED_SEARCH_PLACEHOLDERS = {
  fuzzy: '模糊搜索标题、核心要点、技术标签或来源（支持多词/容错/跳字，如 deepseek r1、agent rag）...',
  exact: '精准匹配连续字面文本（如 Gemini、OpenAI、arXiv、GitHub）...',
  regex: '正则表达式匹配（如 (OpenAI|Anthropic)、v\\d+\\.\\d+、#[A-Za-z-]+）...',
};

export function FilterBar({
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
  matchedCount,
  totalCount,
  totalMatches,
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
    <UnifiedSearchBar
      query={query}
      onQueryChange={onQueryChange}
      searchMode={searchMode}
      onSearchModeChange={onSearchModeChange}
      caseSensitive={caseSensitive}
      onToggleCaseSensitive={onToggleCaseSensitive}
      highlightEnabled={highlightEnabled}
      onToggleHighlight={onToggleHighlight}
      slashShortcutEnabled={slashShortcutEnabled}
      compiled={compiled}
      ariaLabel="搜索前沿动态内容"
      sectionAriaLabel="筛选与搜索"
      placeholders={FEED_SEARCH_PLACEHOLDERS}
      matchedCount={matchedCount}
      totalCount={totalCount}
      itemUnit="条动态"
      totalMatches={totalMatches}
    >
      {/* Row 2: Category Tabs + Active Tag Pill + Date / Read Controls */}
      <div className="flex flex-col gap-2.5 border-t border-zinc-100 pt-2.5 lg:flex-row lg:items-center lg:justify-between dark:border-zinc-800/80">
        <div className="flex flex-wrap items-center gap-2">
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

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-400" />
            <select
              aria-label="日期筛选"
              value={dateFilter}
              onChange={(e) => onDateFilterChange(e.target.value)}
              className="h-8 rounded-lg border border-zinc-200 bg-zinc-50 pr-7 pl-8 font-mono text-xs text-zinc-700 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200"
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
              'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors',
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
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">全部标为已读</span>
            </button>
          )}
        </div>
      </div>
    </UnifiedSearchBar>
  );
}
