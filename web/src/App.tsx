import { useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { AboutPage } from './pages/AboutPage';
import { CheatsheetPage } from './pages/CheatsheetPage';
import { FeedPage } from './pages/FeedPage';
import { NotesPage } from './pages/NotesPage';
import { ProjectsPage } from './pages/ProjectsPage';
import type { ThemeMode } from './types';
import { loadTheme, saveTheme } from './utils/storage';

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());

  useEffect(() => {
    saveTheme(theme);
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  return (
    <HashRouter>
      <div className="flex min-h-screen flex-col">
        <Navbar theme={theme} onToggleTheme={handleToggleTheme} />

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
          <Routes>
            <Route path="/" element={<FeedPage />} />
            <Route path="/notes" element={<NotesPage />} />
            <Route path="/notes/:slug" element={<NotesPage />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/cheatsheet" element={<CheatsheetPage />} />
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
