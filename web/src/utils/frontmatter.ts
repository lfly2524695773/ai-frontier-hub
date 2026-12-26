import type { CheatsheetSection, NoteFrontmatter } from '../types';

export interface ParsedMarkdown {
  frontmatter: Record<string, string | string[]>;
  content: string;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Browser-safe zero-dependency YAML frontmatter parser (avoids Node Buffer polyfill issues).
 */
export function parseFrontmatter(raw: string): ParsedMarkdown {
  const normalized = raw.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, content: normalized };
  }

  const [, yamlBlock, body] = match;
  const frontmatter: Record<string, string | string[]> = {};
  let currentListKey: string | null = null;

  for (const rawLine of yamlBlock.split('\n')) {
    const line = rawLine.trimEnd();
    if (!line.trim() || line.trim().startsWith('#')) {
      continue;
    }

    const listItemMatch = line.match(/^\s*-\s+(.*)$/);
    if (listItemMatch && currentListKey) {
      const existing = frontmatter[currentListKey];
      if (Array.isArray(existing)) {
        existing.push(unquote(listItemMatch[1]));
      }
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kvMatch) {
      currentListKey = null;
      continue;
    }

    const key = kvMatch[1].trim();
    const rawVal = kvMatch[2].trim();

    if (!rawVal) {
      frontmatter[key] = [];
      currentListKey = key;
      continue;
    }

    currentListKey = null;
    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      const inner = rawVal.slice(1, -1).trim();
      frontmatter[key] = inner
        ? inner.split(',').map((item) => unquote(item)).filter(Boolean)
        : [];
    } else {
      frontmatter[key] = unquote(rawVal);
    }
  }

  return { frontmatter, content: body.trim() };
}

export function extractNoteFrontmatter(raw: Record<string, string | string[]>, fallbackTitle: string): NoteFrontmatter {
  const title = typeof raw.title === 'string' && raw.title ? raw.title : fallbackTitle;
  const date = typeof raw.date === 'string' && raw.date ? raw.date : '2026-12-26';
  const category = typeof raw.category === 'string' && raw.category ? raw.category : '技术笔记';
  const tags = Array.isArray(raw.tags)
    ? raw.tags
    : typeof raw.tags === 'string' && raw.tags
      ? raw.tags.split(',').map((t) => t.trim()).filter(Boolean)
      : [];
  const summary = typeof raw.summary === 'string' ? raw.summary : undefined;
  return { title, date, category, tags, summary };
}

export function estimateReadingMinutes(markdown: string): number {
  const plain = markdown.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*`[\]()]/g, ' ');
  const cjkChars = (plain.match(/[\u4e00-\u9fff]/g) || []).length;
  const latinWords = (plain.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
  const minutes = Math.ceil(cjkChars / 320 + latinWords / 220);
  return Math.max(1, minutes);
}

/**
 * Splits a cheatsheet Markdown document into collapsible H2 sections.
 */
export function parseCheatsheetSections(raw: string): {
  title: string;
  intro: string;
  sections: CheatsheetSection[];
} {
  const { frontmatter, content } = parseFrontmatter(raw);
  const lines = content.split('\n');
  let title = typeof frontmatter.title === 'string' ? frontmatter.title : '开发与 AI 工具速查表';
  const introLines: string[] = [];
  const sections: CheatsheetSection[] = [];

  let currentTitle: string | null = null;
  let currentLines: string[] = [];
  let inFence = false;

  const flush = () => {
    if (!currentTitle) return;
    const body = currentLines.join('\n').trim();
    const fenceMatches = body.match(/^```/gm) || [];
    const codeBlockCount = Math.floor(fenceMatches.length / 2);
    const id = currentTitle
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-');
    sections.push({
      id: id || `section-${sections.length + 1}`,
      title: currentTitle,
      content: body,
      codeBlockCount,
    });
  };

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      inFence = !inFence;
    }

    if (!inFence && line.startsWith('# ') && !currentTitle) {
      title = line.slice(2).trim();
      continue;
    }

    if (!inFence && line.startsWith('## ')) {
      flush();
      currentTitle = line.slice(3).trim();
      currentLines = [];
      continue;
    }

    if (currentTitle) {
      currentLines.push(line);
    } else {
      introLines.push(line);
    }
  }
  flush();

  return {
    title,
    intro: introLines.join('\n').trim(),
    sections,
  };
}
