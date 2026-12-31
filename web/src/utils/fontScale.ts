import type { TabFontScales, TabId } from '../types';

export const DEFAULT_TAB_FONT_SCALE = 115;
export const MIN_TAB_FONT_SCALE = 85;
export const MAX_TAB_FONT_SCALE = 150;
export const TAB_FONT_SCALE_STEP = 5;

export const TAB_ITEMS: ReadonlyArray<{ id: TabId; label: string; to: string }> = [
  { id: 'feed', label: '前沿动态', to: '/' },
  { id: 'skills', label: '每日实战', to: '/skills' },
  { id: 'notes', label: '学习笔记', to: '/notes' },
  { id: 'projects', label: '项目作品', to: '/projects' },
  { id: 'cheatsheet', label: '速查表', to: '/cheatsheet' },
  { id: 'about', label: '关于我', to: '/about' },
];

export const TAB_LABEL_MAP: Record<TabId, string> = {
  feed: '前沿动态',
  skills: '每日实战',
  notes: '学习笔记',
  projects: '项目作品',
  cheatsheet: '速查表',
  about: '关于我',
};

export function clampFontScale(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TAB_FONT_SCALE;
  const clamped = Math.min(MAX_TAB_FONT_SCALE, Math.max(MIN_TAB_FONT_SCALE, value));
  return Math.round(clamped / TAB_FONT_SCALE_STEP) * TAB_FONT_SCALE_STEP;
}

export function createDefaultTabFontScales(scale: number = DEFAULT_TAB_FONT_SCALE): TabFontScales {
  const safe = clampFontScale(scale);
  return {
    feed: safe,
    skills: safe,
    notes: safe,
    projects: safe,
    cheatsheet: safe,
    about: safe,
  };
}

export function resolveTabId(pathname: string): TabId {
  if (pathname === '/skills' || pathname.startsWith('/skills/')) return 'skills';
  if (pathname === '/notes' || pathname.startsWith('/notes/')) return 'notes';
  if (pathname === '/projects' || pathname.startsWith('/projects/')) return 'projects';
  if (pathname === '/cheatsheet' || pathname.startsWith('/cheatsheet/')) return 'cheatsheet';
  if (pathname === '/about' || pathname.startsWith('/about/')) return 'about';
  return 'feed';
}
