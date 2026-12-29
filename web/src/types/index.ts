export type FeedCategory = 'paper' | 'release' | 'opensource' | 'engineering';

export type CategoryFilter = 'all' | FeedCategory;

export type DateRangeFilter = 'all' | 'today' | '3d' | '7d' | '30d' | string;

export type ThemeMode = 'light' | 'dark';

export type SearchMode = 'fuzzy' | 'exact' | 'regex';

export interface SearchSettingsProps {
  highlightEnabled: boolean;
  onToggleHighlight: () => void;
  searchMode: SearchMode;
  onSearchModeChange: (mode: SearchMode) => void;
  caseSensitive: boolean;
  onToggleCaseSensitive: () => void;
}

export interface FeedItem {
  id: string;
  title_zh: string;
  title_orig: string;
  url: string;
  source: string;
  category: FeedCategory;
  published_at: string;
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
