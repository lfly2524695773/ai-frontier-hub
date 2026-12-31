export type FeedCategory = 'paper' | 'release' | 'opensource' | 'engineering';

export type CategoryFilter = 'all' | FeedCategory;

export type DateRangeFilter = 'all' | 'today' | '3d' | '7d' | '30d' | string;

export type ThemeMode = 'light' | 'dark';

export type SearchMode = 'fuzzy' | 'exact' | 'regex';

export type TabId = 'feed' | 'skills' | 'notes' | 'projects' | 'cheatsheet' | 'about';

export type TabFontScales = Record<TabId, number>;

export interface SearchSettingsProps {
  highlightEnabled: boolean;
  onToggleHighlight: () => void;
  searchMode: SearchMode;
  onSearchModeChange: (mode: SearchMode) => void;
  caseSensitive: boolean;
  onToggleCaseSensitive: () => void;
  slashShortcutEnabled: boolean;
}

export interface FeedItem {
  id: string;
  title_zh: string;
  title_orig: string;
  url: string;
  source: string;
  category: FeedCategory;
  published_at: string;
  fetched_at?: string | null;
  tldr: string[];
  why_it_matters: string;
  tags: string[];
}

export interface FeedDataset {
  updated_at: string;
  total_count: number;
  items: FeedItem[];
}

export interface NoteFrontmatter {
  title: string;
  date: string;
  category: string;
  tags: string[];
  summary?: string;
}

export interface NoteDocument {
  slug: string;
  frontmatter: NoteFrontmatter;
  content: string;
  readingMinutes: number;
}

export interface ProjectItem {
  id: string;
  name: string;
  tagline: string;
  status: string;
  techStack: string[];
  highlights: string[];
  githubUrl: string;
  demoUrl?: string;
}

export interface CheatsheetSection {
  id: string;
  title: string;
  content: string;
  codeBlockCount: number;
}

export type SkillPlatform = 'youtube' | 'bilibili';

export type PlatformFilter = 'all' | SkillPlatform;

export type SkillSortMode = 'latest' | 'score';

export type ContentBasis = 'gemini_video' | 'transcript' | 'metadata_only';

export type DailyRunStatus = 'picked' | 'no_match' | 'no_candidates' | 'fetch_error';

export interface SkillBreakdown {
  content_basis: ContentBasis;
  basis_notice?: string | null;
  fallback_reason?: string | null;
  core_workflow: string[];
  key_takeaways: string[];
  prerequisites: string[];
}

export interface DailySkillItem {
  id: string;
  dedup_key: string;
  platform: SkillPlatform;
  creator: string;
  title_zh: string;
  title_orig: string;
  why_for_you: string;
  highlights: string[];
  tags: string[];
  duration_sec?: number | null;
  duration_str: string;
  published_at: string;
  recommended_date: string;
  added_at?: string | null;
  score: number;
  matched_goal?: string;
  url: string;
  breakdown: SkillBreakdown;
}

export interface DailyRunLog {
  date: string;
  status: DailyRunStatus;
  picked_count: number;
  picked_ids: string[];
  candidates_fetched: number;
  candidates_screened: number;
  top_score?: number | null;
  note: string;
  source_warnings: string[];
}

export interface DailySkillDataset {
  updated_at: string;
  min_score: number;
  max_daily_picks: number;
  lookback_days: number;
  total_items: number;
  items: DailySkillItem[];
  daily_logs: DailyRunLog[];
  recommended_dedup_keys: string[];
}
