import type { SearchMode, TabFontScales, ThemeMode } from '../types';
import { TAB_ITEMS, clampFontScale, createDefaultTabFontScales } from './fontScale';

const KEYS = {
  READ_IDS: 'ai_hub_read_ids',
  BASKET_IDS: 'ai_hub_basket_ids',
  HIDE_READ: 'ai_hub_hide_read',
  LEARNED_SKILL_IDS: 'ai_hub_learned_skill_ids',
  HIDE_LEARNED_SKILLS: 'ai_hub_hide_learned_skills',
  THEME: 'ai_hub_theme',
  SEARCH_HIGHLIGHT: 'ai_hub_search_highlight',
  SEARCH_MODE: 'ai_hub_search_mode',
  SEARCH_CASE_SENSITIVE: 'ai_hub_search_case_sensitive',
  TAB_FONT_SCALES: 'ai_hub_tab_font_scales',
} as const;

function readStringArray(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode exceptions gracefully
  }
}

export function loadReadIds(): Set<string> {
  return new Set(readStringArray(KEYS.READ_IDS));
}

export function saveReadIds(ids: Set<string>): void {
  writeJson(KEYS.READ_IDS, Array.from(ids));
}

export function loadBasketIds(): string[] {
  return readStringArray(KEYS.BASKET_IDS);
}

export function saveBasketIds(ids: string[]): void {
  writeJson(KEYS.BASKET_IDS, ids);
}

export function loadHideRead(): boolean {
  try {
    return localStorage.getItem(KEYS.HIDE_READ) === 'true';
  } catch {
    return false;
  }
}

export function saveHideRead(hideRead: boolean): void {
  try {
    localStorage.setItem(KEYS.HIDE_READ, hideRead ? 'true' : 'false');
  } catch {
    // Ignore
  }
}

export function loadTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(KEYS.THEME);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore
  }
  if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function saveTheme(theme: ThemeMode): void {
  try {
    localStorage.setItem(KEYS.THEME, theme);
  } catch {
    // Ignore
  }
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }
}

export function loadSearchHighlight(): boolean {
  try {
    const saved = localStorage.getItem(KEYS.SEARCH_HIGHLIGHT);
    if (saved === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveSearchHighlight(enabled: boolean): void {
  try {
    localStorage.setItem(KEYS.SEARCH_HIGHLIGHT, enabled ? 'true' : 'false');
  } catch {
    // Ignore
  }
}

export function loadSearchMode(): SearchMode {
  try {
    const saved = localStorage.getItem(KEYS.SEARCH_MODE);
    if (saved === 'fuzzy' || saved === 'exact' || saved === 'regex') {
      return saved;
    }
  } catch {
    // Ignore
  }
  return 'fuzzy';
}

export function saveSearchMode(mode: SearchMode): void {
  try {
    localStorage.setItem(KEYS.SEARCH_MODE, mode);
  } catch {
    // Ignore
  }
}

export function loadSearchCaseSensitive(): boolean {
  try {
    return localStorage.getItem(KEYS.SEARCH_CASE_SENSITIVE) === 'true';
  } catch {
    return false;
  }
}

export function saveSearchCaseSensitive(caseSensitive: boolean): void {
  try {
    localStorage.setItem(KEYS.SEARCH_CASE_SENSITIVE, caseSensitive ? 'true' : 'false');
  } catch {
    // Ignore
  }
}

export function loadLearnedSkillIds(): Set<string> {
  return new Set(readStringArray(KEYS.LEARNED_SKILL_IDS));
}

export function saveLearnedSkillIds(ids: Set<string>): void {
  writeJson(KEYS.LEARNED_SKILL_IDS, Array.from(ids));
}

export function loadHideLearnedSkills(): boolean {
  try {
    return localStorage.getItem(KEYS.HIDE_LEARNED_SKILLS) === 'true';
  } catch {
    return false;
  }
}

export function saveHideLearnedSkills(hideLearned: boolean): void {
  try {
    localStorage.setItem(KEYS.HIDE_LEARNED_SKILLS, hideLearned ? 'true' : 'false');
  } catch {
    // Ignore
  }
}

export function loadTabFontScales(): TabFontScales {
  const defaults = createDefaultTabFontScales();
  try {
    const raw = localStorage.getItem(KEYS.TAB_FONT_SCALES);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaults;
    }
    const record = parsed as Record<string, unknown>;
    const result = { ...defaults };
    for (const { id } of TAB_ITEMS) {
      const value = record[id];
      if (typeof value === 'number' && Number.isFinite(value)) {
        result[id] = clampFontScale(value);
      }
    }
    return result;
  } catch {
    return defaults;
  }
}

export function saveTabFontScales(scales: TabFontScales): void {
  writeJson(KEYS.TAB_FONT_SCALES, scales);
}
