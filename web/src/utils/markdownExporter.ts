import type { FeedCategory, FeedItem } from '../types';

export const CATEGORY_META: Record<
  FeedCategory,
  {
    label: string;
    shortLabel: string;
    badgeClass: string;
    dotClass: string;
  }
> = {
  paper: {
    label: '前沿论文',
    shortLabel: '论文',
    badgeClass:
      'bg-indigo-50 text-indigo-700 ring-indigo-600/20 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-400/30',
    dotClass: 'bg-indigo-500',
  },
  release: {
    label: '大厂发布',
    shortLabel: '大厂发布',
    badgeClass:
      'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/30',
    dotClass: 'bg-emerald-500',
  },
  opensource: {
    label: '开源项目',
    shortLabel: '开源',
    badgeClass:
      'bg-amber-50 text-amber-700 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/30',
    dotClass: 'bg-amber-500',
  },
  engineering: {
    label: '工程实践',
    shortLabel: '工程',
    badgeClass:
      'bg-sky-50 text-sky-700 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/30',
    dotClass: 'bg-sky-500',
  },
};

export function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toTocSlug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
}

/**
 * Strictly follows PRD 4.2 standardized Markdown export template for Notebook RAG ingestion.
 */
export function formatArticleMarkdown(item: FeedItem): string {
  const tagsLine = item.tags.map((tag) => `\`${tag}\``).join(', ');
  const tldrLines = item.tldr.map((point, index) => `${index + 1}. ${point}`).join('\n');

  return [
    `## ${item.title_zh}`,
    `- **原文标题**：${item.title_orig}`,
    `- **信息来源**：${item.source}`,
    `- **发布日期**：${item.published_at}`,
    `- **技术分类**：${item.category}`,
    `- **关键词标签**：${tagsLine}`,
    `- **原文链接**：[${item.url}](${item.url})`,
    '',
    '### 核心要点 (TL;DR)',
    tldrLines,
    '',
    '### 学习价值',
    `> ${item.why_it_matters}`,
    '',
    '---',
  ].join('\n');
}

/**
 * Merges multiple selected FeedItems into a single Notebook-ready Markdown digest with TOC.
 */
export function formatDigestMarkdown(items: FeedItem[], dateStr = getTodayDateString()): string {
  const tocLines = items.map(
    (item, index) => `${index + 1}. [${item.title_zh}](#${toTocSlug(item.title_zh)}) — \`${item.category}\` (${item.published_at})`,
  );

  const body = items.map((item) => formatArticleMarkdown(item)).join('\n\n');

  return [
    `# AI 前沿观察站 · 精选合集 (${dateStr})`,
    '',
    `- **导出日期**：${dateStr}`,
    `- **收录篇数**：${items.length} 篇`,
    `- **来源站点**：AI Frontier Hub (node.lfly520.top)`,
    '',
    '## 目录 (Table of Contents)',
    ...tocLines,
    '',
    '---',
    '',
    body,
    '',
  ].join('\n');
}

export function buildSingleFilename(item: FeedItem): string {
  const safeSlug = item.title_orig
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return `${item.published_at}_${safeSlug || item.id}.md`;
}

export function buildDigestFilename(dateStr = getTodayDateString()): string {
  return `AI_Frontier_Digest_${dateStr}.md`;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy execCommand copy fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function downloadMarkdownFile(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
