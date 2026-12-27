import { useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { AboutPage } from './pages/AboutPage';
import { CheatsheetPage } from './pages/CheatsheetPage';
import { FeedPage } from './pages/FeedPage';
import { NotesPage } from './pages/NotesPage';
import { ProjectsPage } from './pages/ProjectsPage';
import type { SearchMode, ThemeMode } from './types';
import {
  loadSearchHighlight,
  loadSearchMode,
  loadTheme,
  saveSearchHighlight,
  saveSearchMode,
  saveTheme,
} from './utils/storage';

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());
  const [searchHighlight, setSearchHighlight] = useState<boolean>(() => loadSearchHighlight());
  const [searchMode, setSearchMode] = useState<SearchMode>(() => loadSearchMode());

  useEffect(() => {
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    saveSearchHighlight(searchHighlight);
  }, [searchHighlight]);

  useEffect(() => {
    saveSearchMode(searchMode);
  }, [searchMode]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const handleToggleSearchHighlight = () => {
    setSearchHighlight((prev) => !prev);
  };

  return (
    <HashRouter>
      <div className="flex min-h-screen flex-col">
        <Navbar
          theme={theme}
          onToggleTheme={handleToggleTheme}
          searchHighlight={searchHighlight}
          onToggleSearchHighlight={handleToggleSearchHighlight}
          searchMode={searchMode}
          onSearchModeChange={setSearchMode}
        />

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
          <Routes>
            <Route path="/" element={<FeedPage />} />
            <Route path="/notes" element={<NotesPage />} />
            <Route path="/notes/:slug" element={<NotesPage />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route
              path="/cheatsheet"
              element={
                <CheatsheetPage
                  highlightEnabled={searchHighlight}
                  onToggleHighlight={handleToggleSearchHighlight}
                  searchMode={searchMode}
                  onSearchModeChange={setSearchMode}
                />
              }
            />
            <Route path="/about" element={<AboutPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>

        <footer className="border-t border-zinc-200/80 bg-white/60 py-5 dark:border-zinc-800/80 dark:bg-zinc-950/60">
          <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 text-xs text-zinc-500 sm:flex-row sm:px-6 dark:text-zinc-400">
            <p className="font-mono">AI Frontier Hub · node.lfly520.top</p>
            <p>Pure Static Frontend · Scheduled JSON Digest · Local RAG Markdown Export</p>
          </div>
        </footer>
      </div>
    </HashRouter>
  );
}

export default App;
