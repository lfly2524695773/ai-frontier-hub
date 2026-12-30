import { useEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  BookOpen,
  Highlighter,
  Layers,
  Menu,
  Moon,
  Radar,
  Settings,
  Sun,
  Terminal,
  User,
  X,
  Zap,
} from 'lucide-react';
import type { SearchMode, ThemeMode } from '../types';

interface NavbarProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  searchHighlight: boolean;
  onToggleSearchHighlight: () => void;
  searchMode: SearchMode;
  onSearchModeChange: (mode: SearchMode) => void;
  searchCaseSensitive: boolean;
  onToggleSearchCaseSensitive: () => void;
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
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsContainerRef = useRef<HTMLDivElement>(null);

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
                className="absolute top-full right-0 z-50 mt-2 w-72 rounded-xl border border-zinc-200/90 bg-white p-3.5 shadow-lg ring-1 ring-black/5 dark:border-zinc-800 dark:bg-zinc-900 dark:ring-white/5"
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
                  {/* Toggle: Search Highlight */}
                  <div className="flex items-start justify-between gap-3">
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
