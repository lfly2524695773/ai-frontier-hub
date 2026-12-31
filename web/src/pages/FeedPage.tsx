import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Clock, Inbox, RefreshCw, RotateCcw } from 'lucide-react';
import { ExportBasket } from '../components/ExportBasket';
import { FeedCard } from '../components/FeedCard';
import { FilterBar } from '../components/FilterBar';
import type {
  CategoryFilter,
  DateRangeFilter,
  FeedDataset,
  FeedItem,
  SearchSettingsProps,
} from '../types';
import { CATEGORY_META, getTodayDateString } from '../utils/markdownExporter';
import { compileSearch, evaluateFieldsSearch } from '../utils/searchMatcher';
import {
  STORAGE_SYNC_EVENT,
  loadBasketIds,
  loadHideRead,
  loadReadIds,
  saveBasketIds,
  saveHideRead,
  saveReadIds,
} from '../utils/storage';

function compareStringDesc(a?: string | null, b?: string | null): number {
  const valA = a ?? '';
  const valB = b ?? '';
  if (valA === valB) return 0;
  return valB > valA ? 1 : -1;
}

function compareTimestampDesc(a?: string | null, b?: string | null): number {
  const valA = a?.trim() ?? '';
  const valB = b?.trim() ?? '';
  if (valA === valB) return 0;
  if (!valA) return 1;
  if (!valB) return -1;
  const timeA = Date.parse(valA);
  const timeB = Date.parse(valB);
  if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
    return timeB - timeA;
  }
  return valB > valA ? 1 : -1;
}

function diffDaysFromToday(isoDate: string, todayIso: string): number {
  const target = new Date(`${isoDate}T00:00:00Z`).getTime();
  const today = new Date(`${todayIso}T00:00:00Z`).getTime();
  if (Number.isNaN(target) || Number.isNaN(today)) return 999;
  return Math.floor((today - target) / (1000 * 60 * 60 * 24));
}

function matchesDateFilter(publishedAt: string, filter: DateRangeFilter, todayIso: string): boolean {
  if (filter === 'all') return true;
  if (/^\d{4}-\d{2}-\d{2}$/.test(filter)) {
    return publishedAt === filter;
  }
  const diff = diffDaysFromToday(publishedAt, todayIso);
  if (filter === 'today') return diff <= 0;
  if (filter === '3d') return diff <= 3;
  if (filter === '7d') return diff <= 7;
  if (filter === '30d') return diff <= 30;
  return true;
}

function formatUpdatedAt(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function FeedPage({
  highlightEnabled,
  onToggleHighlight,
  searchMode,
  onSearchModeChange,
  caseSensitive,
  onToggleCaseSensitive,
  slashShortcutEnabled,
}: SearchSettingsProps) {
  const [dataset, setDataset] = useState<FeedDataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [dateFilter, setDateFilter] = useState<DateRangeFilter>('all');
  const [activeTag, setActiveTag] = useState<string | null>(null);

  const [readIds, setReadIds] = useState<Set<string>>(() => loadReadIds());
  const [basketIds, setBasketIds] = useState<string[]>(() => loadBasketIds());
  const [hideRead, setHideRead] = useState<boolean>(() => loadHideRead());

  const fetchFeed = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(`./data/data.json?t=${Date.now()}`, {
        signal,
        cache: 'no-store',
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
      }
      const parsed = (await resp.json()) as FeedDataset;
      if (!parsed || !Array.isArray(parsed.items)) {
        throw new Error('data.json 格式异常：缺少 items 数组');
      }
      setDataset(parsed);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : '加载前沿动态数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchFeed(controller.signal);
    return () => controller.abort();
  }, [fetchFeed]);

  useEffect(() => {
    saveReadIds(readIds);
  }, [readIds]);

  useEffect(() => {
    saveBasketIds(basketIds);
  }, [basketIds]);

  useEffect(() => {
    saveHideRead(hideRead);
  }, [hideRead]);

  useEffect(() => {
    const handleStorageSync = () => {
      setReadIds(loadReadIds());
      setBasketIds(loadBasketIds());
      setHideRead(loadHideRead());
    };

    window.addEventListener(STORAGE_SYNC_EVENT, handleStorageSync);
    return () => window.removeEventListener(STORAGE_SYNC_EVENT, handleStorageSync);
  }, []);

  const items = dataset?.items ?? [];
  const todayIso = useMemo(() => getTodayDateString(), []);

  const availableDates = useMemo(() => {
    const unique = new Set(items.map((item) => item.published_at));
    return Array.from(unique).sort((a, b) => (a < b ? 1 : -1));
  }, [items]);

  const compiled = useMemo(
    () => compileSearch(query, searchMode, searchMode === 'fuzzy' ? false : caseSensitive),
    [query, searchMode, caseSensitive],
  );

  const preSearchItems = useMemo(() => {
    return items.filter((item) => {
      if (hideRead && readIds.has(item.id)) return false;
      if (!matchesDateFilter(item.published_at, dateFilter, todayIso)) return false;
      if (activeTag && !item.tags.some((t) => t.toLowerCase() === activeTag.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [items, hideRead, readIds, dateFilter, todayIso, activeTag]);

  const evaluatedBaseItems = useMemo(() => {
    if (compiled.error) {
      return preSearchItems.map((item) => ({
        item,
        matched: true,
        matchCount: 0,
        plan: null,
      }));
    }

    return preSearchItems
      .map((item) => {
        const fields = [
          CATEGORY_META[item.category].label,
          item.source,
          item.published_at,
          item.title_zh,
          item.title_orig,
          ...item.tldr,
          item.why_it_matters,
          ...item.tags.map((t) => `#${t}`),
        ];
        const result = evaluateFieldsSearch(fields, compiled);
        return {
          item,
          ...result,
        };
      })
      .filter((entry) => entry.matched);
  }, [preSearchItems, compiled]);

  const categoryCounts = useMemo<Record<CategoryFilter, number>>(() => {
    const counts: Record<CategoryFilter, number> = {
      all: evaluatedBaseItems.length,
      paper: 0,
      release: 0,
      opensource: 0,
      engineering: 0,
    };
    for (const { item } of evaluatedBaseItems) {
      counts[item.category] += 1;
    }
    return counts;
  }, [evaluatedBaseItems]);

  const scopeTotalCount = useMemo(() => {
    if (category === 'all') return preSearchItems.length;
    return preSearchItems.filter((item) => item.category === category).length;
  }, [preSearchItems, category]);

  const visibleEntries = useMemo(() => {
    const filtered =
      category === 'all'
        ? evaluatedBaseItems
        : evaluatedBaseItems.filter(({ item }) => item.category === category);
    return [...filtered].sort((a, b) => {
      const pubDiff = compareStringDesc(a.item.published_at, b.item.published_at);
      if (pubDiff !== 0) return pubDiff;
      const fetchedDiff = compareTimestampDesc(a.item.fetched_at, b.item.fetched_at);
      if (fetchedDiff !== 0) return fetchedDiff;
      return compareStringDesc(a.item.id, b.item.id);
    });
  }, [evaluatedBaseItems, category]);

  const totalMatches = useMemo(
    () => visibleEntries.reduce((sum, entry) => sum + entry.matchCount, 0),
    [visibleEntries],
  );

  const unreadTotal = useMemo(
    () => items.filter((item) => !readIds.has(item.id)).length,
    [items, readIds],
  );

  const visibleUnreadCount = useMemo(
    () => visibleEntries.filter(({ item }) => !readIds.has(item.id)).length,
    [visibleEntries, readIds],
  );

  const basketItems = useMemo<FeedItem[]>(() => {
    const byId = new Map(items.map((it) => [it.id, it]));
    return basketIds.map((id) => byId.get(id)).filter((it): it is FeedItem => Boolean(it));
  }, [items, basketIds]);

  const basketIdSet = useMemo(() => new Set(basketIds), [basketIds]);

  const handleToggleRead = (id: string) => {
    setReadIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleMarkRead = (id: string) => {
    setReadIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const handleMarkVisibleRead = () => {
    setReadIds((prev) => {
      const next = new Set(prev);
      for (const { item } of visibleEntries) {
        next.add(item.id);
      }
      return next;
    });
  };

  const handleToggleBasket = (id: string) => {
    setBasketIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSelectTag = (tag: string) => {
    setActiveTag((prev) => (prev === tag ? null : tag));
  };

  const handleResetFilters = () => {
    setQuery('');
    setCategory('all');
    setDateFilter('all');
    setActiveTag(null);
    setHideRead(false);
  };

  return (
    <div className="mx-auto max-w-[var(--page-stream-max-width,64rem)] space-y-5 pb-20">
      {/* Compact Header & Live Telemetry Strip */}
      <header className="flex flex-col justify-between gap-3 md:flex-row md:items-end md:gap-4">
        <div className="min-w-0 space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-zinc-900 sm:text-2xl dark:text-zinc-50">
            AI 前沿动态观察站
          </h1>
          <p className="text-xs leading-relaxed text-zinc-500 sm:text-sm dark:text-zinc-400">
            每日自动抓取提炼论文、大厂发布与高星开源项目，支持一键单篇 / 批量导出标准化 Markdown 导入 Notebook 深度 RAG 学习。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-500 md:shrink-0 md:justify-end dark:text-zinc-400">
          {dataset?.updated_at && (
            <span className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 dark:border-zinc-800 dark:bg-zinc-900">
              <Clock className="h-3 w-3 text-indigo-500" />
              <span>更新于 {formatUpdatedAt(dataset.updated_at)}</span>
            </span>
          )}
          <span className="rounded-md border border-zinc-200 bg-white px-2 py-1 dark:border-zinc-800 dark:bg-zinc-900">
            共 <strong className="text-zinc-900 dark:text-zinc-100">{items.length}</strong> 条 · 未读{' '}
            <strong className="text-indigo-600 dark:text-indigo-400">{unreadTotal}</strong>
          </span>
        </div>
      </header>

      {/* Filter Bar */}
      <FilterBar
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
        matchedCount={visibleEntries.length}
        totalCount={scopeTotalCount}
        totalMatches={totalMatches}
        category={category}
        onCategoryChange={setCategory}
        categoryCounts={categoryCounts}
        dateFilter={dateFilter}
        onDateFilterChange={setDateFilter}
        availableDates={availableDates}
        activeTag={activeTag}
        onClearTag={() => setActiveTag(null)}
        hideRead={hideRead}
        onToggleHideRead={() => setHideRead((prev) => !prev)}
        onMarkVisibleRead={handleMarkVisibleRead}
        visibleUnreadCount={visibleUnreadCount}
      />

      {/* Loading State */}
      {loading && (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="animate-pulse rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/50"
            >
              <div className="mb-3 h-4 w-48 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="mb-2 h-5 w-3/4 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="mb-4 h-3 w-1/2 rounded bg-zinc-100 dark:bg-zinc-800/70" />
              <div className="space-y-2">
                <div className="h-3 w-full rounded bg-zinc-100 dark:bg-zinc-800/70" />
                <div className="h-3 w-11/12 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                <div className="h-3 w-4/5 rounded bg-zinc-100 dark:bg-zinc-800/70" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-rose-200 bg-rose-50/70 p-8 text-center dark:border-rose-500/30 dark:bg-rose-950/20">
          <AlertCircle className="h-7 w-7 text-rose-500" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-rose-800 dark:text-rose-200">
              无法加载前沿动态数据
            </p>
            <p className="font-mono text-xs text-rose-600 dark:text-rose-300">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => void fetchFeed()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>重新加载</span>
          </button>
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && visibleEntries.length === 0 && (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-zinc-300 bg-white/60 p-10 text-center dark:border-zinc-700 dark:bg-zinc-900/30">
          <Inbox className="h-8 w-8 text-zinc-400" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
              {query.trim()
                ? `没有匹配 “${query.trim()}” 的前沿动态`
                : '当前筛选条件下暂无匹配内容'}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              可以尝试切换搜索模式、放宽日期范围或关闭“隐藏已读”。
            </p>
          </div>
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
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>重置全部筛选</span>
            </button>
          </div>
        </div>
      )}

      {/* Feed Cards */}
      {!loading && !error && visibleEntries.length > 0 && (
        <div className="space-y-3.5">
          {visibleEntries.map(({ item, plan, matchCount }) => (
            <FeedCard
              key={item.id}
              item={item}
              isRead={readIds.has(item.id)}
              inBasket={basketIdSet.has(item.id)}
              activeTag={activeTag}
              searchPlan={plan}
              highlightEnabled={highlightEnabled}
              matchCount={matchCount}
              onToggleRead={handleToggleRead}
              onMarkRead={handleMarkRead}
              onToggleBasket={handleToggleBasket}
              onSelectTag={handleSelectTag}
            />
          ))}
        </div>
      )}

      {/* Floating Batch Export Basket */}
      <ExportBasket
        items={basketItems}
        onRemoveItem={(id) => setBasketIds((prev) => prev.filter((item) => item !== id))}
        onClearBasket={() => setBasketIds([])}
      />
    </div>
  );
}
