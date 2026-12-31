import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { NavLink } from 'react-router-dom';
import {
  ALargeSmall,
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  Highlighter,
  Layers,
  Menu,
  Minus,
  Moon,
  MoveHorizontal,
  Plus,
  Radar,
  RotateCcw,
  Settings,
  Sun,
  Terminal,
  Upload,
  User,
  X,
  Zap,
} from 'lucide-react';
import type { SearchMode, TabFontScales, TabId, ThemeMode } from '../types';
import {
  DEFAULT_TAB_FONT_SCALE,
  MAX_TAB_FONT_SCALE,
  MIN_TAB_FONT_SCALE,
  TAB_FONT_SCALE_STEP,
  TAB_ITEMS,
  TAB_LABEL_MAP,
} from '../utils/fontScale';
import {
  DEFAULT_PAGE_MARGIN,
  MAX_PAGE_MARGIN,
  MIN_PAGE_MARGIN,
  ORIGINAL_PAGE_MARGIN,
  PAGE_MARGIN_STEP,
  getPageMarginLabel,
  resolvePageWidths,
} from '../utils/pageMargin';
import {
  applyStorageBackup,
  downloadStorageBackup,
  parseStorageBackup,
  type ParsedStorageBackup,
  type StorageImportMode,
} from '../utils/storage';

interface NavbarProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  searchHighlight: boolean;
  onToggleSearchHighlight: () => void;
  searchMode: SearchMode;
  onSearchModeChange: (mode: SearchMode) => void;
  searchCaseSensitive: boolean;
  onToggleSearchCaseSensitive: () => void;
  searchSlashShortcut: boolean;
  onToggleSearchSlashShortcut: () => void;
  activeTabId: TabId;
  tabFontScales: TabFontScales;
  onChangeTabFontScale: (tabId: TabId, nextScale: number) => void;
  onApplyFontScaleToAll: (scale: number) => void;
  onResetTabFontScale: (tabId: TabId) => void;
  onResetAllFontScales: () => void;
  pageMargin: number;
  onChangePageMargin: (nextMargin: number) => void;
  onResetPageMargin: () => void;
}

const NAV_ITEMS = [
  { to: '/', label: '前沿动态', icon: Radar, end: true },
  { to: '/skills', label: '每日实战', icon: Zap, end: false },
  { to: '/notes', label: '学习笔记', icon: BookOpen, end: false },
  { to: '/projects', label: '项目作品', icon: Layers, end: false },
  { to: '/cheatsheet', label: '速查表', icon: Terminal, end: false },
  { to: '/about', label: '关于我', icon: User, end: false },
] as const;

const SEARCH_MODE_OPTIONS: Array<{ value: SearchMode; label: string }> = [
  { value: 'fuzzy', label: '模糊' },
  { value: 'exact', label: '精准' },
  { value: 'regex', label: '正则' },
];

export function Navbar({
  theme,
  onToggleTheme,
  searchHighlight,
  onToggleSearchHighlight,
  searchMode,
  onSearchModeChange,
  searchCaseSensitive,
  onToggleSearchCaseSensitive,
  searchSlashShortcut,
  onToggleSearchSlashShortcut,
  activeTabId,
  tabFontScales,
  onChangeTabFontScale,
  onApplyFontScaleToAll,
  onResetTabFontScale,
  onResetAllFontScales,
  pageMargin,
  onChangePageMargin,
  onResetPageMargin,
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [allTabsFontOpen, setAllTabsFontOpen] = useState(false);
  const [syncedAllFeedback, setSyncedAllFeedback] = useState(false);
  const [pendingBackup, setPendingBackup] = useState<{
    filename: string;
    parsed: ParsedStorageBackup;
  } | null>(null);
  const [backupNotice, setBackupNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const settingsContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const syncTimerRef = useRef<number | null>(null);
  const backupNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
      if (backupNoticeTimerRef.current !== null) {
        window.clearTimeout(backupNoticeTimerRef.current);
      }
    };
  }, []);

  const showBackupNotice = (type: 'success' | 'error', message: string, autoClearMs?: number) => {
    setBackupNotice({ type, message });
    if (backupNoticeTimerRef.current !== null) {
      window.clearTimeout(backupNoticeTimerRef.current);
      backupNoticeTimerRef.current = null;
    }
    if (autoClearMs) {
      backupNoticeTimerRef.current = window.setTimeout(() => {
        setBackupNotice(null);
        backupNoticeTimerRef.current = null;
      }, autoClearMs);
    }
  };

  const handleExportBackup = () => {
    const payload = downloadStorageBackup();
    setPendingBackup(null);
    showBackupNotice(
      'success',
      `已导出备份（已读 ${payload.data.read_ids.length} · 已学 ${payload.data.learned_skill_ids.length} · 导出篮 ${payload.data.basket_ids.length}）`,
      3200,
    );
  };

  const handleBackupFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      setPendingBackup(null);
      showBackupNotice('error', '备份文件超过 5MB，请确认是否选错文件。');
      return;
    }

    try {
      const text = await file.text();
      const result = parseStorageBackup(text);
      if (!result.ok) {
        setPendingBackup(null);
        showBackupNotice('error', result.error);
        return;
      }
      setBackupNotice(null);
      setPendingBackup({ filename: file.name, parsed: result.backup });
    } catch {
      setPendingBackup(null);
      showBackupNotice('error', '读取备份文件失败，请重试。');
    }
  };

  const handleConfirmImport = (mode: StorageImportMode) => {
    if (!pendingBackup) return;
    const summary = applyStorageBackup(pendingBackup.parsed, mode);
    setPendingBackup(null);
    const modeLabel = mode === 'merge' ? '已合并导入' : '已覆盖恢复';
    showBackupNotice(
      'success',
      `${modeLabel}（已读 ${summary.readCount} · 已学 ${summary.learnedCount} · 导出篮 ${summary.basketCount}）`,
      3500,
    );
  };

  const activeFontScale = tabFontScales[activeTabId];
  const activeTabLabel = TAB_LABEL_MAP[activeTabId];
  const allMatchActiveScale = TAB_ITEMS.every(({ id }) => tabFontScales[id] === activeFontScale);
  const hasAnyNonDefaultScale = TAB_ITEMS.some(
    ({ id }) => tabFontScales[id] !== DEFAULT_TAB_FONT_SCALE,
  );
  const customizedCount = TAB_ITEMS.filter(
    ({ id }) => tabFontScales[id] !== DEFAULT_TAB_FONT_SCALE,
  ).length;
  const pageWidths = resolvePageWidths(pageMargin);
  const defaultPageWidths = resolvePageWidths(DEFAULT_PAGE_MARGIN);
  const pageMarginLabel = getPageMarginLabel(pageMargin);

  const handleSyncToAll = () => {
    onApplyFontScaleToAll(activeFontScale);
    setSyncedAllFeedback(true);
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
    }
    syncTimerRef.current = window.setTimeout(() => {
      setSyncedAllFeedback(false);
      syncTimerRef.current = null;
    }, 1500);
  };

  useEffect(() => {
    if (!settingsOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        settingsContainerRef.current &&
        !settingsContainerRef.current.contains(event.target as Node)
      ) {
        setSettingsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSettingsOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [settingsOpen]);

  return (
    <header className="sticky top-0 z-40 border-b border-zinc-200/80 bg-white/85 backdrop-blur-md dark:border-zinc-800/80 dark:bg-zinc-950/85">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <NavLink
          to="/"
          onClick={() => setMobileOpen(false)}
          className="group flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-sky-400 shadow-xs transition-transform group-hover:scale-105 dark:bg-zinc-100 dark:text-indigo-600">
            <Radar className="h-4 w-4" />
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-semibold tracking-tight">AI Frontier Hub</span>
            <span className="hidden rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 sm:inline-block dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              node.lfly520.top
            </span>
          </div>
        </NavLink>

        {/* Desktop Nav */}
        <nav aria-label="主导航" className="hidden items-center gap-1 md:flex">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                [
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                  isActive
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100',
                ].join(' ')
              }
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="flex items-center gap-1.5">
          {/* Top-right Settings Popover */}
          <div ref={settingsContainerRef} className="relative">
            <button
              type="button"
              onClick={() => setSettingsOpen((prev) => !prev)}
              aria-label="站点设置"
              aria-expanded={settingsOpen}
              aria-haspopup="dialog"
              title="站点设置"
              className={[
                'inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors',
                settingsOpen
                  ? 'border-indigo-500/60 bg-indigo-50 text-indigo-600 dark:border-indigo-400/50 dark:bg-indigo-500/15 dark:text-indigo-300'
                  : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100',
              ].join(' ')}
            >
              <Settings className="h-4 w-4" />
            </button>

            {settingsOpen && (
              <div
                role="dialog"
                aria-label="显示与搜索设置"
                className="absolute top-full right-0 z-50 mt-2 max-h-[calc(100vh-5rem)] w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-zinc-200/90 bg-white p-3.5 shadow-lg ring-1 ring-black/5 dark:border-zinc-800 dark:bg-zinc-900 dark:ring-white/5"
              >
                <div className="mb-3 flex items-center justify-between border-b border-zinc-100 pb-2 dark:border-zinc-800">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    显示与搜索设置
                  </span>
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(false)}
                    aria-label="关闭设置"
                    className="rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="space-y-3.5">
                  {/* Per-Tab Font Scale Controls */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100">
                        <ALargeSmall className="h-3.5 w-3.5 text-indigo-500" />
                        <span>签页独立字号</span>
                      </div>
                      <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                        当前 · {activeTabLabel}
                      </span>
                    </div>

                    {/* Active Tab Quick Stepper */}
                    <div className="rounded-lg border border-zinc-200/80 bg-zinc-50/80 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                      <div className="flex items-center justify-between gap-2">
                        <div className="inline-flex flex-1 items-center justify-between rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-zinc-700/80 dark:bg-zinc-900">
                          <button
                            type="button"
                            disabled={activeFontScale <= MIN_TAB_FONT_SCALE}
                            onClick={() =>
                              onChangeTabFontScale(
                                activeTabId,
                                activeFontScale - TAB_FONT_SCALE_STEP,
                              )
                            }
                            aria-label={`减小${activeTabLabel}字号`}
                            title={`减小字号 (-${TAB_FONT_SCALE_STEP}%)`}
                            className="inline-flex h-7 w-8 items-center justify-center rounded-md text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-35 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>

                          <div className="flex items-baseline gap-1 px-2">
                            <span className="font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                              {activeFontScale}%
                            </span>
                            {activeFontScale === DEFAULT_TAB_FONT_SCALE && (
                              <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                                默认
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={activeFontScale >= MAX_TAB_FONT_SCALE}
                            onClick={() =>
                              onChangeTabFontScale(
                                activeTabId,
                                activeFontScale + TAB_FONT_SCALE_STEP,
                              )
                            }
                            aria-label={`增大${activeTabLabel}字号`}
                            title={`增大字号 (+${TAB_FONT_SCALE_STEP}%)`}
                            className="inline-flex h-7 w-8 items-center justify-center rounded-md text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-35 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={activeFontScale === DEFAULT_TAB_FONT_SCALE}
                          onClick={() => onResetTabFontScale(activeTabId)}
                          aria-label={`重置${activeTabLabel}字号为默认 ${DEFAULT_TAB_FONT_SCALE}%`}
                          title={`重置当前签页为默认 ${DEFAULT_TAB_FONT_SCALE}%`}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-35 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={allMatchActiveScale && !syncedAllFeedback}
                          onClick={handleSyncToAll}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-indigo-600 transition-colors hover:bg-indigo-50 disabled:cursor-not-allowed disabled:text-zinc-400 disabled:hover:bg-transparent dark:text-indigo-400 dark:hover:bg-indigo-500/15 dark:disabled:text-zinc-600"
                        >
                          {syncedAllFeedback ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-500" />
                              <span className="text-emerald-600 dark:text-emerald-400">
                                已同步全部签页
                              </span>
                            </>
                          ) : (
                            <span>同步到全部签页</span>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={!hasAnyNonDefaultScale}
                          onClick={onResetAllFontScales}
                          className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                        >
                          全部重置 ({DEFAULT_TAB_FONT_SCALE}%)
                        </button>
                      </div>
                    </div>

                    {/* Collapsible All 6 Tabs List */}
                    <div className="rounded-lg border border-zinc-200/70 bg-white dark:border-zinc-800 dark:bg-zinc-950/40">
                      <button
                        type="button"
                        aria-expanded={allTabsFontOpen}
                        onClick={() => setAllTabsFontOpen((prev) => !prev)}
                        className="flex w-full items-center justify-between px-2.5 py-1.5 text-[11px] font-medium text-zinc-600 transition-colors hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100"
                      >
                        <span className="inline-flex items-center gap-1">
                          {allTabsFontOpen ? (
                            <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
                          )}
                          <span>全部签页独立设置</span>
                        </span>
                        <span className="font-mono text-[10px] text-zinc-400 dark:text-zinc-500">
                          {customizedCount > 0 ? `${customizedCount}/6 已自定义` : '6 个签页'}
                        </span>
                      </button>

                      {allTabsFontOpen && (
                        <div className="space-y-1 border-t border-zinc-100 p-1.5 dark:border-zinc-800/80">
                          {TAB_ITEMS.map(({ id, label }) => {
                            const scale = tabFontScales[id];
                            const isCurrent = id === activeTabId;
                            const isDefault = scale === DEFAULT_TAB_FONT_SCALE;
                            return (
                              <div
                                key={id}
                                className={[
                                  'flex items-center justify-between gap-2 rounded-md px-2 py-1 text-[11px]',
                                  isCurrent
                                    ? 'bg-indigo-50/80 text-indigo-900 dark:bg-indigo-500/15 dark:text-indigo-100'
                                    : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/50',
                                ].join(' ')}
                              >
                                <span className="inline-flex items-center gap-1.5 font-medium">
                                  <span
                                    className={[
                                      'h-1.5 w-1.5 rounded-full',
                                      isCurrent
                                        ? 'bg-indigo-500 dark:bg-indigo-400'
                                        : 'bg-zinc-300 dark:bg-zinc-700',
                                    ].join(' ')}
                                  />
                                  <span>{label}</span>
                                </span>

                                <div className="inline-flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    disabled={scale <= MIN_TAB_FONT_SCALE}
                                    onClick={() =>
                                      onChangeTabFontScale(id, scale - TAB_FONT_SCALE_STEP)
                                    }
                                    aria-label={`减小${label}字号`}
                                    className="inline-flex h-5 w-5 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200/80 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                                  >
                                    <Minus className="h-3 w-3" />
                                  </button>

                                  <button
                                    type="button"
                                    disabled={isDefault}
                                    onClick={() => onResetTabFontScale(id)}
                                    title={
                                      isDefault
                                        ? `当前为默认字号 ${DEFAULT_TAB_FONT_SCALE}%`
                                        : `点击重置${label}为默认 ${DEFAULT_TAB_FONT_SCALE}%`
                                    }
                                    className={[
                                      'min-w-[2.75rem] rounded px-1 py-0.5 text-center font-mono text-[11px] transition-colors',
                                      isDefault
                                        ? 'cursor-default text-zinc-500 dark:text-zinc-400'
                                        : 'cursor-pointer font-semibold text-indigo-600 hover:bg-indigo-100/70 dark:text-indigo-300 dark:hover:bg-indigo-500/20',
                                    ].join(' ')}
                                  >
                                    {scale}%
                                  </button>

                                  <button
                                    type="button"
                                    disabled={scale >= MAX_TAB_FONT_SCALE}
                                    onClick={() =>
                                      onChangeTabFontScale(id, scale + TAB_FONT_SCALE_STEP)
                                    }
                                    aria-label={`增大${label}字号`}
                                    className="inline-flex h-5 w-5 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200/80 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                                  >
                                    <Plus className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Page Side Margin Controls */}
                  <div className="space-y-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100">
                        <MoveHorizontal className="h-3.5 w-3.5 text-indigo-500" />
                        <span>页面两侧留白</span>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                        <span>
                          {pageMargin} · {pageMarginLabel} · {pageWidths.basePx}px
                        </span>
                        {pageMargin === DEFAULT_PAGE_MARGIN && (
                          <span className="font-sans text-[10px] text-indigo-600 dark:text-indigo-400">
                            默认
                          </span>
                        )}
                      </span>
                    </div>

                    <div className="rounded-lg border border-zinc-200/80 bg-zinc-50/80 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={pageMargin <= MIN_PAGE_MARGIN}
                          onClick={() => onChangePageMargin(pageMargin - PAGE_MARGIN_STEP)}
                          aria-label="减小页面两侧留白"
                          title={`减小留白 (-${PAGE_MARGIN_STEP}，版心更宽)`}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-35 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>

                        <input
                          type="range"
                          min={MIN_PAGE_MARGIN}
                          max={MAX_PAGE_MARGIN}
                          step={PAGE_MARGIN_STEP}
                          value={pageMargin}
                          onChange={(e) => onChangePageMargin(Number(e.target.value))}
                          aria-label="调节页面两侧留白"
                          aria-valuetext={`${pageMargin}，${pageMarginLabel}，基准版心 ${pageWidths.basePx} 像素`}
                          className="h-1.5 w-full flex-1 cursor-pointer appearance-none rounded-full bg-zinc-200 accent-indigo-600 dark:bg-zinc-700 dark:accent-indigo-400"
                        />

                        <button
                          type="button"
                          disabled={pageMargin >= MAX_PAGE_MARGIN}
                          onClick={() => onChangePageMargin(pageMargin + PAGE_MARGIN_STEP)}
                          aria-label="增大页面两侧留白"
                          title={`增大留白 (+${PAGE_MARGIN_STEP}，版心更收拢)`}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-35 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={pageMargin === DEFAULT_PAGE_MARGIN}
                          onClick={onResetPageMargin}
                          aria-label={`重置页面两侧留白为默认 ${DEFAULT_PAGE_MARGIN}`}
                          title={`重置为默认留白 (${DEFAULT_PAGE_MARGIN} · ${defaultPageWidths.basePx}px)`}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-35 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="mt-2 flex items-center justify-between text-[10px] text-zinc-400 dark:text-zinc-500">
                        <button
                          type="button"
                          onClick={() => onChangePageMargin(MIN_PAGE_MARGIN)}
                          className={[
                            'rounded px-1 py-0.2 transition-colors hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200',
                            pageMargin === MIN_PAGE_MARGIN
                              ? 'font-semibold text-indigo-600 dark:text-indigo-400'
                              : '',
                          ].join(' ')}
                        >
                          宽屏 0
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangePageMargin(ORIGINAL_PAGE_MARGIN)}
                          className={[
                            'rounded px-1 py-0.2 transition-colors hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200',
                            pageMargin === ORIGINAL_PAGE_MARGIN
                              ? 'font-semibold text-indigo-600 dark:text-indigo-400'
                              : '',
                          ].join(' ')}
                        >
                          原宽 50
                        </button>
                        <button
                          type="button"
                          onClick={onResetPageMargin}
                          className={[
                            'rounded px-1 py-0.2 transition-colors hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200',
                            pageMargin === DEFAULT_PAGE_MARGIN
                              ? 'font-semibold text-indigo-600 dark:text-indigo-400'
                              : '',
                          ].join(' ')}
                        >
                          默认 {DEFAULT_PAGE_MARGIN}
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangePageMargin(MAX_PAGE_MARGIN)}
                          className={[
                            'rounded px-1 py-0.2 transition-colors hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200',
                            pageMargin === MAX_PAGE_MARGIN
                              ? 'font-semibold text-indigo-600 dark:text-indigo-400'
                              : '',
                          ].join(' ')}
                        >
                          专注 100
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Toggle: Search Highlight */}
                  <div className="flex items-start justify-between gap-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100">
                        <Highlighter className="h-3.5 w-3.5 text-amber-500" />
                        <span>搜索结果文本高亮</span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                        在各标签页搜索时高亮标出匹配的文字与代码片段
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={searchHighlight}
                      aria-label="切换搜索结果文本高亮"
                      onClick={onToggleSearchHighlight}
                      className={[
                        'relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:ring-2 focus:ring-indigo-500/40 focus:outline-none',
                        searchHighlight ? 'bg-indigo-600 dark:bg-indigo-500' : 'bg-zinc-300 dark:bg-zinc-700',
                      ].join(' ')}
                    >
                      <span
                        className={[
                          'inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform',
                          searchHighlight ? 'translate-x-4.5' : 'translate-x-1',
                        ].join(' ')}
                      />
                    </button>
                  </div>

                  {/* Quick Sync: Global Search Mode */}
                  <div className="space-y-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-zinc-800 dark:text-zinc-100">
                        全局搜索模式
                      </span>
                      <span className="font-mono text-[10px] text-zinc-400">
                        {searchMode === 'fuzzy'
                          ? '默认'
                          : searchMode === 'exact'
                            ? '字面'
                            : 'RegExp'}
                      </span>
                    </div>
                    <div
                      role="radiogroup"
                      aria-label="全局搜索模式"
                      className="grid grid-cols-3 gap-1 rounded-lg border border-zinc-200/80 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-950"
                    >
                      {SEARCH_MODE_OPTIONS.map((opt) => {
                        const active = searchMode === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => onSearchModeChange(opt.value)}
                            className={[
                              'rounded-md py-1 text-[11px] font-medium transition-colors',
                              active
                                ? 'bg-zinc-900 text-white shadow-2xs dark:bg-zinc-100 dark:text-zinc-950'
                                : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100',
                            ].join(' ')}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <div className="space-y-0.5">
                        <span className="text-xs font-medium text-zinc-800 dark:text-zinc-100">
                          区分大小写 <span className="font-mono text-[11px] text-zinc-400">(Aa)</span>
                        </span>
                        <p className="text-[10px] text-zinc-400 dark:text-zinc-500">
                          {searchMode === 'fuzzy' ? '模糊查找自动忽略大小写' : '仅精准与正则模式生效'}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        disabled={searchMode === 'fuzzy'}
                        aria-checked={searchMode !== 'fuzzy' && searchCaseSensitive}
                        aria-label="切换搜索区分大小写"
                        onClick={onToggleSearchCaseSensitive}
                        className={[
                          'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:ring-2 focus:ring-indigo-500/40 focus:outline-none',
                          searchMode === 'fuzzy'
                            ? 'cursor-not-allowed bg-zinc-200 opacity-60 dark:bg-zinc-800'
                            : searchCaseSensitive
                              ? 'cursor-pointer bg-indigo-600 dark:bg-indigo-500'
                              : 'cursor-pointer bg-zinc-300 dark:bg-zinc-700',
                        ].join(' ')}
                      >
                        <span
                          className={[
                            'inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform',
                            searchMode !== 'fuzzy' && searchCaseSensitive
                              ? 'translate-x-4.5'
                              : 'translate-x-1',
                          ].join(' ')}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <div className="space-y-0.5">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100">
                          <span>按快捷键聚焦搜索</span>
                          <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded border border-zinc-200 bg-zinc-50 px-1 font-mono text-[10px] text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
                            /
                          </kbd>
                        </span>
                        <p className="text-[10px] text-zinc-400 dark:text-zinc-500">
                          非输入状态下按 / 键快速聚焦当前页搜索框
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={searchSlashShortcut}
                        aria-label="切换按斜杠键聚焦搜索框"
                        onClick={onToggleSearchSlashShortcut}
                        className={[
                          'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:ring-2 focus:ring-indigo-500/40 focus:outline-none',
                          searchSlashShortcut
                            ? 'bg-indigo-600 dark:bg-indigo-500'
                            : 'bg-zinc-300 dark:bg-zinc-700',
                        ].join(' ')}
                      >
                        <span
                          className={[
                            'inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform',
                            searchSlashShortcut ? 'translate-x-4.5' : 'translate-x-1',
                          ].join(' ')}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Quick Sync: Theme */}
                  <div className="flex items-center justify-between border-t border-zinc-100 pt-3 dark:border-zinc-800">
                    <span className="text-xs font-medium text-zinc-800 dark:text-zinc-100">
                      深色外观
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={theme === 'dark'}
                      aria-label="切换深色外观"
                      onClick={onToggleTheme}
                      className={[
                        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:ring-2 focus:ring-indigo-500/40 focus:outline-none',
                        theme === 'dark' ? 'bg-indigo-600 dark:bg-indigo-500' : 'bg-zinc-300 dark:bg-zinc-700',
                      ].join(' ')}
                    >
                      <span
                        className={[
                          'inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform',
                          theme === 'dark' ? 'translate-x-4.5' : 'translate-x-1',
                        ].join(' ')}
                      />
                    </button>
                  </div>

                  {/* LocalStorage Backup & Restore */}
                  <div className="space-y-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100">
                        <Database className="h-3.5 w-3.5 text-indigo-500" />
                        <span>配置与进度备份</span>
                      </div>
                      <p className="text-[10px] leading-relaxed text-zinc-400 dark:text-zinc-500">
                        导出或导入已读、已学、导出篮与全部显示/留白/字号设置 (.json)
                      </p>
                    </div>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={(e) => void handleBackupFileChange(e)}
                      className="hidden"
                      aria-label="选择 JSON 备份文件"
                    />

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={handleExportBackup}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-700/80 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        <Download className="h-3.5 w-3.5 text-indigo-500" />
                        <span>导出 JSON</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-700/80 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        <Upload className="h-3.5 w-3.5 text-indigo-500" />
                        <span>导入 JSON</span>
                      </button>
                    </div>

                    {pendingBackup && (
                      <div className="space-y-2 rounded-lg border border-indigo-200/90 bg-indigo-50/60 p-2.5 dark:border-indigo-500/30 dark:bg-indigo-950/30">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <p className="truncate font-mono text-[11px] font-semibold text-zinc-800 dark:text-zinc-100">
                              {pendingBackup.filename}
                            </p>
                            <p className="text-[10px] leading-relaxed text-zinc-600 dark:text-zinc-300">
                              已读 {pendingBackup.parsed.readCount} 条 · 已学{' '}
                              {pendingBackup.parsed.learnedCount} 条 · 导出篮{' '}
                              {pendingBackup.parsed.basketCount} 条
                              {pendingBackup.parsed.hasPreferences ? ' · 含偏好设置' : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPendingBackup(null)}
                            aria-label="取消导入"
                            className="shrink-0 rounded p-0.5 text-zinc-400 hover:bg-white/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleConfirmImport('merge')}
                            title="保留当前本地进度并与备份合并，偏好设置采用备份值"
                            className="rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-medium text-white transition-colors hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400"
                          >
                            合并导入
                          </button>
                          <button
                            type="button"
                            onClick={() => handleConfirmImport('overwrite')}
                            title="按备份文件完全覆盖当前本地配置与进度"
                            className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                          >
                            覆盖恢复
                          </button>
                        </div>
                      </div>
                    )}

                    {backupNotice && (
                      <div
                        role={backupNotice.type === 'error' ? 'alert' : 'status'}
                        className={[
                          'flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] leading-snug',
                          backupNotice.type === 'error'
                            ? 'border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/35 dark:text-rose-300'
                            : 'border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-950/35 dark:text-emerald-300',
                        ].join(' ')}
                      >
                        {backupNotice.type === 'error' ? (
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{backupNotice.message}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到暗黑模式'}
            title={theme === 'dark' ? '切换到浅色模式' : '切换到暗黑模式'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label="打开导航菜单"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-600 transition-colors hover:bg-zinc-100 md:hidden dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Nav Drawer */}
      {mobileOpen && (
        <nav
          aria-label="移动端导航"
          className="border-t border-zinc-200 bg-white px-4 py-2.5 md:hidden dark:border-zinc-800 dark:bg-zinc-950"
        >
          <div className="grid grid-cols-2 gap-1.5">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  [
                    'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-colors',
                    isActive
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900',
                  ].join(' ')
                }
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </NavLink>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}
