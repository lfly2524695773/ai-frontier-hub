import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { BackToTop } from './components/BackToTop';
import { Navbar } from './components/Navbar';
import type { SearchMode, SearchSettingsProps, TabFontScales, TabId, ThemeMode } from './types';

const FeedPage = lazy(() =>
  import('./pages/FeedPage').then((module) => ({ default: module.FeedPage })),
);
const DailySkillPage = lazy(() =>
  import('./pages/DailySkillPage').then((module) => ({ default: module.DailySkillPage })),
);
const NotesPage = lazy(() =>
  import('./pages/NotesPage').then((module) => ({ default: module.NotesPage })),
);
const ProjectsPage = lazy(() =>
  import('./pages/ProjectsPage').then((module) => ({ default: module.ProjectsPage })),
);
const CheatsheetPage = lazy(() =>
  import('./pages/CheatsheetPage').then((module) => ({ default: module.CheatsheetPage })),
);
const AboutPage = lazy(() =>
  import('./pages/AboutPage').then((module) => ({ default: module.AboutPage })),
);

function RouteLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[40vh] items-center justify-center"
    >
      <div className="flex items-center gap-2.5 rounded-full border border-zinc-200/80 bg-white/80 px-4 py-2 text-xs text-zinc-500 shadow-xs dark:border-zinc-800/80 dark:bg-zinc-900/80 dark:text-zinc-400">
        <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-500" />
        <span>正在加载页面...</span>
      </div>
    </div>
  );
}

interface RouteErrorBoundaryProps {
  children: ReactNode;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
}

class RouteErrorBoundary extends Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
  state: RouteErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): RouteErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
          <p className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
            页面模块加载失败（可能刚发布新版本）
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg border border-zinc-300 bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            刷新页面重试
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
import {
  DEFAULT_TAB_FONT_SCALE,
  clampFontScale,
  createDefaultTabFontScales,
  resolveTabId,
} from './utils/fontScale';
import {
  DEFAULT_PAGE_MARGIN,
  clampPageMargin,
  resolvePageWidths,
} from './utils/pageMargin';
import {
  STORAGE_SYNC_EVENT,
  loadPageMargin,
  loadSearchCaseSensitive,
  loadSearchHighlight,
  loadSearchMode,
  loadSearchSlashShortcut,
  loadTabFontScales,
  loadTheme,
  savePageMargin,
  saveSearchCaseSensitive,
  saveSearchHighlight,
  saveSearchMode,
  saveSearchSlashShortcut,
  saveTabFontScales,
  saveTheme,
} from './utils/storage';

function AppShell() {
  const location = useLocation();
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());
  const [searchHighlight, setSearchHighlight] = useState<boolean>(() => loadSearchHighlight());
  const [searchMode, setSearchMode] = useState<SearchMode>(() => loadSearchMode());
  const [searchCaseSensitive, setSearchCaseSensitive] = useState<boolean>(() =>
    loadSearchCaseSensitive(),
  );
  const [searchSlashShortcut, setSearchSlashShortcut] = useState<boolean>(() =>
    loadSearchSlashShortcut(),
  );
  const [tabFontScales, setTabFontScales] = useState<TabFontScales>(() => loadTabFontScales());
  const [pageMargin, setPageMargin] = useState<number>(() => loadPageMargin());

  useEffect(() => {
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    saveSearchHighlight(searchHighlight);
  }, [searchHighlight]);

  useEffect(() => {
    saveSearchMode(searchMode);
  }, [searchMode]);

  useEffect(() => {
    saveSearchCaseSensitive(searchCaseSensitive);
  }, [searchCaseSensitive]);

  useEffect(() => {
    saveSearchSlashShortcut(searchSlashShortcut);
  }, [searchSlashShortcut]);

  useEffect(() => {
    saveTabFontScales(tabFontScales);
  }, [tabFontScales]);

  useEffect(() => {
    savePageMargin(pageMargin);
  }, [pageMargin]);

  useEffect(() => {
    const handleStorageSync = () => {
      setTheme(loadTheme());
      setSearchHighlight(loadSearchHighlight());
      setSearchMode(loadSearchMode());
      setSearchCaseSensitive(loadSearchCaseSensitive());
      setSearchSlashShortcut(loadSearchSlashShortcut());
      setTabFontScales(loadTabFontScales());
      setPageMargin(loadPageMargin());
    };

    window.addEventListener(STORAGE_SYNC_EVENT, handleStorageSync);
    return () => window.removeEventListener(STORAGE_SYNC_EVENT, handleStorageSync);
  }, []);

  const activeTabId = resolveTabId(location.pathname);
  const activeFontScale = tabFontScales[activeTabId];

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const handleToggleSearchHighlight = () => {
    setSearchHighlight((prev) => !prev);
  };

  const handleToggleSearchCaseSensitive = () => {
    setSearchCaseSensitive((prev) => !prev);
  };

  const handleToggleSearchSlashShortcut = () => {
    setSearchSlashShortcut((prev) => !prev);
  };

  const handleChangeTabFontScale = (tabId: TabId, nextScale: number) => {
    const safeScale = clampFontScale(nextScale);
    setTabFontScales((prev) => {
      if (prev[tabId] === safeScale) return prev;
      return { ...prev, [tabId]: safeScale };
    });
  };

  const handleApplyFontScaleToAll = (scale: number) => {
    setTabFontScales(createDefaultTabFontScales(scale));
  };

  const handleResetTabFontScale = (tabId: TabId) => {
    handleChangeTabFontScale(tabId, DEFAULT_TAB_FONT_SCALE);
  };

  const handleResetAllFontScales = () => {
    setTabFontScales(createDefaultTabFontScales(DEFAULT_TAB_FONT_SCALE));
  };

  const handleChangePageMargin = (nextMargin: number) => {
    const safeMargin = clampPageMargin(nextMargin);
    setPageMargin((prev) => (prev === safeMargin ? prev : safeMargin));
  };

  const handleResetPageMargin = () => {
    setPageMargin(DEFAULT_PAGE_MARGIN);
  };

  const pageWidths = resolvePageWidths(pageMargin);

  const searchProps: SearchSettingsProps = {
    highlightEnabled: searchHighlight,
    onToggleHighlight: handleToggleSearchHighlight,
    searchMode,
    onSearchModeChange: setSearchMode,
    caseSensitive: searchCaseSensitive,
    onToggleCaseSensitive: handleToggleSearchCaseSensitive,
    slashShortcutEnabled: searchSlashShortcut,
  };

  const mainLayoutStyle = {
    '--tab-font-scale': String(activeFontScale / 100),
    '--page-max-width': `${pageWidths.basePx}px`,
    '--page-stream-max-width': `${pageWidths.streamPx}px`,
    '--page-narrow-max-width': `${pageWidths.narrowPx}px`,
  } as CSSProperties;

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar
        theme={theme}
        onToggleTheme={handleToggleTheme}
        searchHighlight={searchHighlight}
        onToggleSearchHighlight={handleToggleSearchHighlight}
        searchMode={searchMode}
        onSearchModeChange={setSearchMode}
        searchCaseSensitive={searchCaseSensitive}
        onToggleSearchCaseSensitive={handleToggleSearchCaseSensitive}
        searchSlashShortcut={searchSlashShortcut}
        onToggleSearchSlashShortcut={handleToggleSearchSlashShortcut}
        activeTabId={activeTabId}
        tabFontScales={tabFontScales}
        onChangeTabFontScale={handleChangeTabFontScale}
        onApplyFontScaleToAll={handleApplyFontScaleToAll}
        onResetTabFontScale={handleResetTabFontScale}
        onResetAllFontScales={handleResetAllFontScales}
        pageMargin={pageMargin}
        onChangePageMargin={handleChangePageMargin}
        onResetPageMargin={handleResetPageMargin}
      />

      <main
        className="tab-font-scope mx-auto w-full max-w-[var(--page-max-width)] flex-1 px-4 py-6 sm:px-6 sm:py-8"
        style={mainLayoutStyle}
      >
        <RouteErrorBoundary key={location.pathname}>
          <Suspense fallback={<RouteLoadingFallback />}>
            <Routes>
              <Route path="/" element={<FeedPage {...searchProps} />} />
              <Route path="/skills" element={<DailySkillPage {...searchProps} />} />
              <Route path="/notes" element={<NotesPage {...searchProps} />} />
              <Route path="/notes/:slug" element={<NotesPage {...searchProps} />} />
              <Route path="/projects" element={<ProjectsPage {...searchProps} />} />
              <Route path="/cheatsheet" element={<CheatsheetPage {...searchProps} />} />
              <Route path="/about" element={<AboutPage {...searchProps} />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </RouteErrorBoundary>
      </main>

      <footer className="border-t border-zinc-200/80 bg-white/60 py-5 dark:border-zinc-800/80 dark:bg-zinc-950/60">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 text-xs text-zinc-500 sm:flex-row sm:px-6 dark:text-zinc-400">
          <p className="font-mono">AI Frontier Hub · node.lfly520.top</p>
          <p>Pure Static Frontend · Scheduled JSON Digest · Local RAG Markdown Export</p>
        </div>
      </footer>

      <BackToTop />
    </div>
  );
}

export function App() {
  return (
    <HashRouter>
      <AppShell />
    </HashRouter>
  );
}

export default App;
