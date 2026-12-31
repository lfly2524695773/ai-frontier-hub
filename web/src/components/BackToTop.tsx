import { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';

const VISIBILITY_SCROLL_THRESHOLD = 320;

export function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let rafId: number | null = null;

    const updateVisibility = () => {
      rafId = null;
      const next = window.scrollY > VISIBILITY_SCROLL_THRESHOLD;
      setVisible((prev) => (prev === next ? prev : next));
    };

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(updateVisibility);
    };

    updateVisibility();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  const handleClick = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label="回到顶部"
      title="回到顶部"
      tabIndex={visible ? 0 : -1}
      aria-hidden={!visible}
      className={[
        'back-to-top-btn fixed right-4 bottom-5 z-30 inline-flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200/90 bg-white/95 text-zinc-600 shadow-lg shadow-zinc-900/10 backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 hover:border-indigo-300 hover:text-indigo-600 focus:ring-2 focus:ring-indigo-500/40 focus:outline-none sm:right-6 sm:bottom-6 dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:text-zinc-300 dark:shadow-black/40 dark:hover:border-indigo-500/50 dark:hover:text-indigo-300',
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0',
      ].join(' ')}
    >
      <ArrowUp className="h-4 w-4" />
    </button>
  );
}
