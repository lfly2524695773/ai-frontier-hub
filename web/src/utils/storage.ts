import type { SearchMode, TabFontScales, ThemeMode } from '../types';
import { TAB_ITEMS, clampFontScale, createDefaultTabFontScales } from './fontScale';
import { DEFAULT_PAGE_MARGIN, clampPageMargin } from './pageMargin';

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
  SEARCH_SLASH_SHORTCUT: 'ai_hub_search_slash_shortcut',
  TAB_FONT_SCALES: 'ai_hub_tab_font_scales',
  PAGE_MARGIN: 'ai_hub_page_margin',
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

export function loadSearchSlashShortcut(): boolean {
  try {
    const saved = localStorage.getItem(KEYS.SEARCH_SLASH_SHORTCUT);
    if (saved === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveSearchSlashShortcut(enabled: boolean): void {
  try {
    localStorage.setItem(KEYS.SEARCH_SLASH_SHORTCUT, enabled ? 'true' : 'false');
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

export function loadPageMargin(): number {
  try {
    const raw = localStorage.getItem(KEYS.PAGE_MARGIN);
    if (raw === null) return DEFAULT_PAGE_MARGIN;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_PAGE_MARGIN;
    return clampPageMargin(parsed);
  } catch {
    return DEFAULT_PAGE_MARGIN;
  }
}

export function savePageMargin(margin: number): void {
  try {
    localStorage.setItem(KEYS.PAGE_MARGIN, String(clampPageMargin(margin)));
  } catch {
    // Ignore
  }
}

export const STORAGE_SYNC_EVENT = 'ai-frontier-hub:storage-sync';

export type StorageImportMode = 'merge' | 'overwrite';

export interface StorageBackupData {
  read_ids: string[];
  basket_ids: string[];
  hide_read: boolean;
  learned_skill_ids: string[];
  hide_learned_skills: boolean;
  theme: ThemeMode;
  search_highlight: boolean;
  search_mode: SearchMode;
  search_case_sensitive: boolean;
  search_slash_shortcut: boolean;
  tab_font_scales: TabFontScales;
  page_margin: number;
}

export interface StorageBackupPayload {
  schema: 'ai-frontier-hub-backup';
  version: 1;
  exported_at: string;
  data: StorageBackupData;
}

export interface ParsedStorageBackup {
  exportedAt: string | null;
  data: Partial<StorageBackupData>;
  readCount: number;
  learnedCount: number;
  basketCount: number;
  hasPreferences: boolean;
}

export type ParseStorageBackupResult =
  | { ok: true; backup: ParsedStorageBackup }
  | { ok: false; error: string };

function sanitizeStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        result.push(trimmed);
      }
    }
  }
  return result;
}

function sanitizeTabFontScales(value: unknown): TabFontScales | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const scales = createDefaultTabFontScales();
  let matchedAny = false;
  for (const { id } of TAB_ITEMS) {
    const raw = record[id];
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      scales[id] = clampFontScale(raw);
      matchedAny = true;
    }
  }
  return matchedAny ? scales : undefined;
}

export function createStorageBackupPayload(): StorageBackupPayload {
  return {
    schema: 'ai-frontier-hub-backup',
    version: 1,
    exported_at: new Date().toISOString(),
    data: {
      read_ids: Array.from(loadReadIds()),
      basket_ids: loadBasketIds(),
      hide_read: loadHideRead(),
      learned_skill_ids: Array.from(loadLearnedSkillIds()),
      hide_learned_skills: loadHideLearnedSkills(),
      theme: loadTheme(),
      search_highlight: loadSearchHighlight(),
      search_mode: loadSearchMode(),
      search_case_sensitive: loadSearchCaseSensitive(),
      search_slash_shortcut: loadSearchSlashShortcut(),
      tab_font_scales: loadTabFontScales(),
      page_margin: loadPageMargin(),
    },
  };
}

export function buildStorageBackupFilename(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `ai-frontier-hub-backup-${y}-${m}-${d}.json`;
}

export function downloadStorageBackup(): StorageBackupPayload {
  const payload = createStorageBackupPayload();
  const content = `${JSON.stringify(payload, null, 2)}\n`;
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = buildStorageBackupFilename();
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return payload;
}

export function parseStorageBackup(rawText: string): ParseStorageBackupResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: '文件不是合法的 JSON 格式，请检查后重试。' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '备份文件根节点必须为 JSON 对象。' };
  }

  const root = parsed as Record<string, unknown>;
  let sourceObj: Record<string, unknown>;
  let exportedAt: string | null = null;

  if (root.schema === 'ai-frontier-hub-backup') {
    if (!root.data || typeof root.data !== 'object' || Array.isArray(root.data)) {
      return { ok: false, error: '备份文件缺少有效的 data 字段。' };
    }
    sourceObj = root.data as Record<string, unknown>;
    exportedAt = typeof root.exported_at === 'string' ? root.exported_at : null;
  } else if (root.schema !== undefined) {
    return { ok: false, error: '不支持的备份文件类型（schema 不匹配）。' };
  } else {
    sourceObj = root;
  }

  const data: Partial<StorageBackupData> = {};
  let recognizedCount = 0;

  const readIds = sanitizeStringList(sourceObj.read_ids);
  if (readIds !== undefined) {
    data.read_ids = readIds;
    recognizedCount += 1;
  }

  const basketIds = sanitizeStringList(sourceObj.basket_ids);
  if (basketIds !== undefined) {
    data.basket_ids = basketIds;
    recognizedCount += 1;
  }

  if (typeof sourceObj.hide_read === 'boolean') {
    data.hide_read = sourceObj.hide_read;
    recognizedCount += 1;
  }

  const learnedSkillIds = sanitizeStringList(sourceObj.learned_skill_ids);
  if (learnedSkillIds !== undefined) {
    data.learned_skill_ids = learnedSkillIds;
    recognizedCount += 1;
  }

  if (typeof sourceObj.hide_learned_skills === 'boolean') {
    data.hide_learned_skills = sourceObj.hide_learned_skills;
    recognizedCount += 1;
  }

  if (sourceObj.theme === 'light' || sourceObj.theme === 'dark') {
    data.theme = sourceObj.theme;
    recognizedCount += 1;
  }

  if (typeof sourceObj.search_highlight === 'boolean') {
    data.search_highlight = sourceObj.search_highlight;
    recognizedCount += 1;
  }

  if (
    sourceObj.search_mode === 'fuzzy' ||
    sourceObj.search_mode === 'exact' ||
    sourceObj.search_mode === 'regex'
  ) {
    data.search_mode = sourceObj.search_mode;
    recognizedCount += 1;
  }

  if (typeof sourceObj.search_case_sensitive === 'boolean') {
    data.search_case_sensitive = sourceObj.search_case_sensitive;
    recognizedCount += 1;
  }

  if (typeof sourceObj.search_slash_shortcut === 'boolean') {
    data.search_slash_shortcut = sourceObj.search_slash_shortcut;
    recognizedCount += 1;
  }

  const tabFontScales = sanitizeTabFontScales(sourceObj.tab_font_scales);
  if (tabFontScales !== undefined) {
    data.tab_font_scales = tabFontScales;
    recognizedCount += 1;
  }

  if (typeof sourceObj.page_margin === 'number' && Number.isFinite(sourceObj.page_margin)) {
    data.page_margin = clampPageMargin(sourceObj.page_margin);
    recognizedCount += 1;
  }

  if (recognizedCount === 0) {
    return {
      ok: false,
      error: '未在文件中识别到任何本站配置或进度字段，请确认选择的是正确的备份文件。',
    };
  }

  const hasPreferences =
    data.theme !== undefined ||
    data.search_highlight !== undefined ||
    data.search_mode !== undefined ||
    data.search_case_sensitive !== undefined ||
    data.search_slash_shortcut !== undefined ||
    data.tab_font_scales !== undefined ||
    data.page_margin !== undefined ||
    data.hide_read !== undefined ||
    data.hide_learned_skills !== undefined;

  return {
    ok: true,
    backup: {
      exportedAt,
      data,
      readCount: data.read_ids?.length ?? 0,
      learnedCount: data.learned_skill_ids?.length ?? 0,
      basketCount: data.basket_ids?.length ?? 0,
      hasPreferences,
    },
  };
}

export function applyStorageBackup(
  backup: ParsedStorageBackup,
  mode: StorageImportMode,
): { readCount: number; learnedCount: number; basketCount: number } {
  const { data } = backup;

  if (data.read_ids !== undefined) {
    const nextRead =
      mode === 'merge' ? new Set([...loadReadIds(), ...data.read_ids]) : new Set(data.read_ids);
    saveReadIds(nextRead);
  }

  if (data.basket_ids !== undefined) {
    const nextBasket =
      mode === 'merge'
        ? Array.from(new Set([...loadBasketIds(), ...data.basket_ids]))
        : data.basket_ids;
    saveBasketIds(nextBasket);
  }

  if (data.hide_read !== undefined) {
    saveHideRead(data.hide_read);
  }

  if (data.learned_skill_ids !== undefined) {
    const nextLearned =
      mode === 'merge'
        ? new Set([...loadLearnedSkillIds(), ...data.learned_skill_ids])
        : new Set(data.learned_skill_ids);
    saveLearnedSkillIds(nextLearned);
  }

  if (data.hide_learned_skills !== undefined) {
    saveHideLearnedSkills(data.hide_learned_skills);
  }

  if (data.theme !== undefined) {
    saveTheme(data.theme);
  }

  if (data.search_highlight !== undefined) {
    saveSearchHighlight(data.search_highlight);
  }

  if (data.search_mode !== undefined) {
    saveSearchMode(data.search_mode);
  }

  if (data.search_case_sensitive !== undefined) {
    saveSearchCaseSensitive(data.search_case_sensitive);
  }

  if (data.search_slash_shortcut !== undefined) {
    saveSearchSlashShortcut(data.search_slash_shortcut);
  }

  if (data.tab_font_scales !== undefined) {
    saveTabFontScales(data.tab_font_scales);
  }

  if (data.page_margin !== undefined) {
    savePageMargin(data.page_margin);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STORAGE_SYNC_EVENT));
  }

  return {
    readCount: loadReadIds().size,
    learnedCount: loadLearnedSkillIds().size,
    basketCount: loadBasketIds().length,
  };
}
