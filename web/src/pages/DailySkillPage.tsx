import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  CalendarDays,
  Clock,
  EyeOff,
  Inbox,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Tag,
  Tv,
  UserRound,
  X,
} from 'lucide-react';
import { DailySkillCard } from '../components/DailySkillCard';
import { UnifiedSearchBar } from '../components/UnifiedSearchBar';
import type {
  DailyRunLog,
  DailySkillDataset,
  DailySkillItem,
  PlatformFilter,
  SearchSettingsProps,
  SkillSortMode,
} from '../types';
import { compileSearch, evaluateFieldsSearch, type SectionSearchPlan } from '../utils/searchMatcher';
import {
  STORAGE_SYNC_EVENT,
  loadHideLearnedSkills,
  loadLearnedSkillIds,
  saveHideLearnedSkills,
  saveLearnedSkillIds,
} from '../utils/storage';

const PLATFORM_TABS: Array<{ key: PlatformFilter; label: string }> = [
  { key: 'all', label: '全部平台' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'bilibili', label: 'B 站' },
];

interface EvaluatedSkillEntry {
  item: DailySkillItem;
  matched: boolean;
  matchCount: number;
  plan: SectionSearchPlan | null;
  hasBreakdownMatch: boolean;
}

interface DayGroup {
  date: string;
  log: DailyRunLog | null;
  entries: EvaluatedSkillEntry[];
}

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

export function DailySkillPage({
  highlightEnabled,
  onToggleHighlight,
  searchMode,
  onSearchModeChange,
  caseSensitive,
  onToggleCaseSensitive,
  slashShortcutEnabled,
}: SearchSettingsProps) {
  const [dataset, setDataset] = useState<DailySkillDataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState<PlatformFilter>('all');
  const [sortMode, setSortMode] = useState<SkillSortMode>('latest');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [activeCreator, setActiveCreator] = useState<string | null>(null);
  const [learnedIds, setLearnedIds] = useState<Set<string>>(() => loadLearnedSkillIds());
  const [hideLearned, setHideLearned] = useState<boolean>(() => loadHideLearnedSkills());

  const fetchSkills = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(`./data/daily_skills.json?t=${Date.now()}`, {
        signal,
        cache: 'no-store',
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
      }
      const parsed = (await resp.json()) as DailySkillDataset;
      if (!parsed || !Array.isArray(parsed.items) || !Array.isArray(parsed.daily_logs)) {
        throw new Error('daily_skills.json 格式异常：缺少 items 或 daily_logs 数组');
      }
      setDataset(parsed);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : '加载每日 AI 实战精选数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchSkills(controller.signal);
    return () => controller.abort();
  }, [fetchSkills]);

  useEffect(() => {
    saveLearnedSkillIds(learnedIds);
  }, [learnedIds]);

  useEffect(() => {
    saveHideLearnedSkills(hideLearned);
  }, [hideLearned]);

  useEffect(() => {
    const handleStorageSync = () => {
      setLearnedIds(loadLearnedSkillIds());
      setHideLearned(loadHideLearnedSkills());
    };

    window.addEventListener(STORAGE_SYNC_EVENT, handleStorageSync);
    return () => window.removeEventListener(STORAGE_SYNC_EVENT, handleStorageSync);
  }, []);

  const items = dataset?.items ?? [];
  const dailyLogs = dataset?.daily_logs ?? [];

  const compiled = useMemo(
    () => compileSearch(query, searchMode, searchMode === 'fuzzy' ? false : caseSensitive),
    [query, searchMode, caseSensitive],
  );

  const preSearchItems = useMemo(() => {
    return items.filter((item) => {
      if (hideLearned && learnedIds.has(item.id)) return false;
      if (activeTag && !item.tags.some((t) => t.toLowerCase() === activeTag.toLowerCase())) {
        return false;
      }
      if (activeCreator && item.creator.toLowerCase() !== activeCreator.toLowerCase()) {
        return false;
      }
      return true;
    });
  }, [items, hideLearned, learnedIds, activeTag, activeCreator]);

  const evaluatedBaseItems = useMemo<EvaluatedSkillEntry[]>(() => {
    if (compiled.error) {
      return preSearchItems.map((item) => ({
        item,
        matched: true,
        matchCount: 0,
        plan: null,
        hasBreakdownMatch: false,
      }));
    }

    return preSearchItems
      .map((item) => {
        const zoneAFields = [
          item.platform === 'youtube' ? 'YouTube' : 'B 站 B站 Bilibili',
          item.creator,
          item.title_zh,
          item.title_orig,
          item.why_for_you,
          item.matched_goal ?? '',
          ...item.highlights,
          ...item.tags.map((t) => `#${t}`),
        ];
        const zoneBFields = [
          ...item.breakdown.core_workflow,
          ...item.breakdown.key_takeaways,
          ...item.breakdown.prerequisites,
        ];
        const fullResult = evaluateFieldsSearch([...zoneAFields, ...zoneBFields], compiled);
        const zoneBResult = compiled.isActive
          ? evaluateFieldsSearch(zoneBFields, compiled)
          : { matched: false, matchCount: 0, plan: null };

        return {
          item,
          ...fullResult,
          hasBreakdownMatch: compiled.isActive && zoneBResult.matchCount > 0,
        };
      })
      .filter((entry) => entry.matched);
  }, [preSearchItems, compiled]);

  const platformCounts = useMemo<Record<PlatformFilter, number>>(() => {
    const counts: Record<PlatformFilter, number> = {
      all: evaluatedBaseItems.length,
      youtube: 0,
      bilibili: 0,
    };
    for (const { item } of evaluatedBaseItems) {
      counts[item.platform] += 1;
    }
    return counts;
  }, [evaluatedBaseItems]);

  const scopeTotalCount = useMemo(() => {
    if (platform === 'all') return preSearchItems.length;
    return preSearchItems.filter((item) => item.platform === platform).length;
  }, [preSearchItems, platform]);

  const visibleEntries = useMemo(() => {
    if (platform === 'all') return evaluatedBaseItems;
    return evaluatedBaseItems.filter(({ item }) => item.platform === platform);
  }, [evaluatedBaseItems, platform]);

  const totalMatches = useMemo(
    () => visibleEntries.reduce((sum, entry) => sum + entry.matchCount, 0),
    [visibleEntries],
  );

  const unlearnedTotal = useMemo(
    () => items.filter((item) => !learnedIds.has(item.id)).length,
    [items, learnedIds],
  );

  const isFiltered =
    Boolean(query.trim()) ||
    platform !== 'all' ||
    Boolean(activeTag) ||
    Boolean(activeCreator) ||
    hideLearned;

  const dayGroups = useMemo<DayGroup[]>(() => {
    const logByDate = new Map<string, DailyRunLog>();
    for (const log of dailyLogs) {
      logByDate.set(log.date, log);
    }

    const entriesByDate = new Map<string, EvaluatedSkillEntry[]>();
    for (const entry of visibleEntries) {
      const d = entry.item.recommended_date;
      const list = entriesByDate.get(d) ?? [];
      list.push(entry);
      entriesByDate.set(d, list);
    }

    const allDates = new Set<string>([...entriesByDate.keys()]);
    if (!isFiltered) {
      for (const log of dailyLogs) {
        allDates.add(log.date);
      }
    }

    return Array.from(allDates)
      .sort((a, b) => compareStringDesc(a, b))
      .map((dateStr) => {
        const entries = [...(entriesByDate.get(dateStr) ?? [])].sort((a, b) => {
          const addedDiff = compareTimestampDesc(a.item.added_at, b.item.added_at);
          if (addedDiff !== 0) return addedDiff;
          if (b.item.score !== a.item.score) return b.item.score - a.item.score;
          const pubDiff = compareStringDesc(a.item.published_at, b.item.published_at);
          if (pubDiff !== 0) return pubDiff;
          return compareStringDesc(a.item.id, b.item.id);
        });
        return {
          date: dateStr,
          log: logByDate.get(dateStr) ?? null,
          entries,
        };
      })
      .filter((group) => group.entries.length > 0 || !isFiltered);
  }, [dailyLogs, visibleEntries, isFiltered]);

  const scoreSortedEntries = useMemo<EvaluatedSkillEntry[]>(() => {
    return [...visibleEntries].sort((a, b) => {
      if (b.item.score !== a.item.score) return b.item.score - a.item.score;
      const recDateDiff = compareStringDesc(
        a.item.recommended_date,
        b.item.recommended_date,
      );
      if (recDateDiff !== 0) return recDateDiff;
      const addedDiff = compareTimestampDesc(a.item.added_at, b.item.added_at);
      if (addedDiff !== 0) return addedDiff;
      const pubDiff = compareStringDesc(a.item.published_at, b.item.published_at);
      if (pubDiff !== 0) return pubDiff;
      return compareStringDesc(a.item.id, b.item.id);
    });
  }, [visibleEntries]);

  const hasResults =
    sortMode === 'score' ? scoreSortedEntries.length > 0 : dayGroups.length > 0;

  const handleToggleLearned = (id: string) => {
    setLearnedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectTag = (tag: string) => {
    setActiveTag((prev) => (prev === tag ? null : tag));
  };

  const handleSelectCreator = (creator: string) => {
    setActiveCreator((prev) =>
      prev && prev.toLowerCase() === creator.toLowerCase() ? null : creator,
    );
  };

  const handleResetFilters = () => {
    setQuery('');
    setPlatform('all');
    setActiveTag(null);
    setActiveCreator(null);
    setHideLearned(false);
  };

  return (
    <div className="mx-auto max-w-[var(--page-stream-max-width,64rem)] space-y-5 pb-16">
      {/* Header */}
      <header className="flex flex-col justify-between gap-3 md:flex-row md:items-end md:gap-4">
        <div className="min-w-0 space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-zinc-900 sm:text-2xl dark:text-zinc-50">
            每日 AI 实战精选
          </h1>
          <p className="text-xs leading-relaxed text-zinc-500 sm:text-sm dark:text-zinc-400">
            从 YouTube 与 B 站白名单硬核创作者中，结合个人学习画像每天精选 0~{dataset?.max_daily_picks ?? 2} 个近 {dataset?.lookback_days ?? 60} 天高含金量 AI 实战视频（≥ {dataset?.min_score ?? 80} 分 · 宁缺毋滥）。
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
            累计精选 <strong className="text-zinc-900 dark:text-zinc-100">{items.length}</strong> 条 · 待学{' '}
            <strong className="text-indigo-600 dark:text-indigo-400">{unlearnedTotal}</strong>
          </span>
        </div>
      </header>

      {/* Search & Filter Bar */}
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
        ariaLabel="搜索每日 AI 实战精选"
        sectionAriaLabel="实战精选搜索与筛选"
        matchedCount={visibleEntries.length}
        totalCount={scopeTotalCount}
        itemUnit="条视频"
        totalMatches={totalMatches}
        placeholders={{
          fuzzy: '搜索视频标题、创作者、推荐理由、实战拆解步骤或标签（如 MCP Agent）...',
          exact: '精准匹配连续字面文本（点击右侧 Aa 区分大小写）...',
          regex: '正则表达式搜索（如 Claude Code|MCP|RAG）...',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Platform Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {PLATFORM_TABS.map(({ key, label }) => {
              const active = platform === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPlatform(key)}
                  className={[
                    'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
                    active
                      ? 'bg-zinc-900 text-white shadow-2xs dark:bg-zinc-100 dark:text-zinc-950'
                      : 'border border-zinc-200/80 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100',
                  ].join(' ')}
                >
                  {key === 'youtube' && <Play className="h-3 w-3 text-red-500" />}
                  {key === 'bilibili' && <Tv className="h-3 w-3 text-sky-500" />}
                  <span>{label}</span>
                  <span
                    className={[
                      'rounded px-1 py-0.2 font-mono text-[10px]',
                      active
                        ? 'bg-white/20 text-white dark:bg-zinc-900/20 dark:text-zinc-900'
                        : 'bg-zinc-200/80 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400',
                    ].join(' ')}
                  >
                    {platformCounts[key]}
                  </span>
                </button>
              );
            })}

            {activeTag && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 font-mono text-[11px] font-medium text-white dark:bg-indigo-500">
                <Tag className="h-3 w-3" />
                <span>#{activeTag}</span>
                <button
                  type="button"
                  onClick={() => setActiveTag(null)}
                  aria-label="清除标签筛选"
                  className="ml-0.5 rounded hover:bg-white/20"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}

            {activeCreator && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white dark:bg-indigo-500">
                <UserRound className="h-3 w-3" />
                <span>创作者: {activeCreator}</span>
                <button
                  type="button"
                  onClick={() => setActiveCreator(null)}
                  aria-label="清除创作者筛选"
                  className="ml-0.5 rounded hover:bg-white/20"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>

          {/* Right Controls: Sort Mode Toggle & Hide Learned */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-950"
              role="group"
              aria-label="排序方式"
            >
              <button
                type="button"
                onClick={() => setSortMode('latest')}
                aria-pressed={sortMode === 'latest'}
                className={[
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  sortMode === 'latest'
                    ? 'bg-zinc-900 text-white shadow-2xs dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100',
                ].join(' ')}
              >
                <Clock className="h-3 w-3" />
                <span>按最新</span>
              </button>
              <button
                type="button"
                onClick={() => setSortMode('score')}
                aria-pressed={sortMode === 'score'}
                className={[
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  sortMode === 'score'
                    ? 'bg-zinc-900 text-white shadow-2xs dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100',
                ].join(' ')}
              >
                <Award className="h-3 w-3" />
                <span>按得分</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setHideLearned((prev) => !prev)}
              aria-pressed={hideLearned}
              className={[
                'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
                hideLearned
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300'
                  : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100',
              ].join(' ')}
            >
              <EyeOff className="h-3.5 w-3.5" />
              <span>隐藏已学</span>
            </button>
          </div>
        </div>
      </UnifiedSearchBar>

      {/* Loading Skeleton */}
      {loading && (
        <div className="space-y-3" aria-busy="true">
          {[1, 2].map((idx) => (
            <div
              key={idx}
              className="animate-pulse rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/50"
            >
              <div className="mb-3 h-4 w-56 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="mb-2 h-5 w-3/4 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="mb-4 h-12 w-full rounded bg-zinc-100 dark:bg-zinc-800/70" />
              <div className="space-y-2">
                <div className="h-3 w-full rounded bg-zinc-100 dark:bg-zinc-800/70" />
                <div className="h-3 w-5/6 rounded bg-zinc-100 dark:bg-zinc-800/70" />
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
              无法加载每日 AI 实战精选数据
            </p>
            <p className="font-mono text-xs text-rose-600 dark:text-rose-300">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => void fetchSkills()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>重新加载</span>
          </button>
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && !hasResults && (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-zinc-300 bg-white/60 p-10 text-center dark:border-zinc-700 dark:bg-zinc-900/30">
          <Inbox className="h-8 w-8 text-zinc-400" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
              {query.trim()
                ? `没有匹配 “${query.trim()}” 的实战精选视频`
                : isFiltered
                  ? '当前筛选条件下暂无匹配视频'
                  : '尚未生成每日 AI 实战精选记录'}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {isFiltered
                ? '可以尝试切换平台筛选、取消“隐藏已学”或重置搜索条件。'
                : '每日定时任务运行后，达标的精选视频或“宁缺毋滥”状态记录将展示在此处。'}
            </p>
          </div>
          {isFiltered && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>重置全部筛选</span>
            </button>
          )}
        </div>
      )}

      {/* Flat Score-Sorted List */}
      {!loading && !error && sortMode === 'score' && scoreSortedEntries.length > 0 && (
        <div className="space-y-3.5">
          {scoreSortedEntries.map(({ item, plan, matchCount, hasBreakdownMatch }) => (
            <DailySkillCard
              key={item.id}
              item={item}
              isLearned={learnedIds.has(item.id)}
              activeTag={activeTag}
              activeCreator={activeCreator}
              searchPlan={plan}
              highlightEnabled={highlightEnabled}
              matchCount={matchCount}
              hasBreakdownMatch={hasBreakdownMatch}
              onToggleLearned={handleToggleLearned}
              onSelectTag={handleSelectTag}
              onSelectCreator={handleSelectCreator}
            />
          ))}
        </div>
      )}

      {/* Date-Grouped Timeline */}
      {!loading && !error && sortMode === 'latest' && dayGroups.length > 0 && (
        <div className="space-y-6">
          {dayGroups.map((group) => (
            <section key={group.date} className="space-y-3">
              {/* Date Section Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 pb-2 dark:border-zinc-800">
                <div className="flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-indigo-500" />
                  <h2 className="font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {group.date}
                  </h2>
                  <span className="rounded-md bg-zinc-100 px-2 py-0.5 font-mono text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                    {group.entries.length > 0 ? `精选 ${group.entries.length} 条` : '0 条推荐'}
                  </span>
                </div>

                {group.log && group.log.candidates_screened > 0 && (
                  <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
                    初筛 {group.log.candidates_screened} 个候选
                    {group.log.top_score !== null && group.log.top_score !== undefined
                      ? ` · 最高 ${group.log.top_score} 分`
                      : ''}
                  </span>
                )}
              </div>

              {/* 0-Pick Day Card ("宁缺毋滥") */}
              {group.entries.length === 0 ? (
                <div className="flex items-start gap-3 rounded-xl border border-dashed border-zinc-200/90 bg-zinc-50/70 px-4 py-4 dark:border-zinc-800 dark:bg-zinc-900/35">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-zinc-200/70 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      今日无高含金量匹配 · 宁缺毋滥
                    </p>
                    <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                      {group.log?.note ||
                        `当日白名单候选视频均未达到 ${dataset?.min_score ?? 80} 分推荐线，不凑数推送。`}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3.5">
                  {group.entries.map(({ item, plan, matchCount, hasBreakdownMatch }) => (
                    <DailySkillCard
                      key={item.id}
                      item={item}
                      isLearned={learnedIds.has(item.id)}
                      activeTag={activeTag}
                      activeCreator={activeCreator}
                      searchPlan={plan}
                      highlightEnabled={highlightEnabled}
                      matchCount={matchCount}
                      hasBreakdownMatch={hasBreakdownMatch}
                      onToggleLearned={handleToggleLearned}
                      onSelectTag={handleSelectTag}
                      onSelectCreator={handleSelectCreator}
                    />
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
