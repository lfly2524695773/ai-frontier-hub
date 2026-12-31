import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Download,
  ExternalLink,
  Plus,
  Sparkles,
} from 'lucide-react';
import type { FeedItem } from '../types';
import {
  CATEGORY_META,
  buildSingleFilename,
  copyToClipboard,
  downloadMarkdownFile,
  formatArticleMarkdown,
} from '../utils/markdownExporter';
import type { SectionSearchPlan } from '../utils/searchMatcher';
import { HighlightText } from './HighlightText';

interface FeedCardProps {
  item: FeedItem;
  isRead: boolean;
  inBasket: boolean;
  activeTag: string | null;
  searchPlan?: SectionSearchPlan | null;
  highlightEnabled?: boolean;
  matchCount?: number;
  onToggleRead: (id: string) => void;
  onMarkRead: (id: string) => void;
  onToggleBasket: (id: string) => void;
  onSelectTag: (tag: string) => void;
}

export function FeedCard({
  item,
  isRead,
  inBasket,
  activeTag,
  searchPlan = null,
  highlightEnabled = false,
  matchCount = 0,
  onToggleRead,
  onMarkRead,
  onToggleBasket,
  onSelectTag,
}: FeedCardProps) {
  const [copied, setCopied] = useState(false);
  const meta = CATEGORY_META[item.category];

  const handleCopyMd = async () => {
    const ok = await copyToClipboard(formatArticleMarkdown(item));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  const handleDownloadMd = () => {
    downloadMarkdownFile(formatArticleMarkdown(item), buildSingleFilename(item));
  };

  return (
    <article
      className={[
        'group rounded-xl border bg-white p-4 transition-all sm:p-5 dark:bg-zinc-900/55',
        isRead
          ? 'border-zinc-200/70 opacity-75 hover:opacity-100 dark:border-zinc-800/60'
          : 'border-zinc-200/90 shadow-2xs hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700',
      ].join(' ')}
    >
      {/* Meta Row */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${meta.badgeClass}`}
          >
            <HighlightText text={meta.label} plan={searchPlan} enabled={highlightEnabled} />
          </span>
          <span className="font-medium text-zinc-600 dark:text-zinc-300">
            <HighlightText text={item.source} plan={searchPlan} enabled={highlightEnabled} />
          </span>
          <span className="text-zinc-300 dark:text-zinc-700">·</span>
          <time className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
            <HighlightText text={item.published_at} plan={searchPlan} enabled={highlightEnabled} />
          </time>
        </div>

        <div className="flex items-center gap-1.5">
          {searchPlan?.compiled.isActive && matchCount > 0 && (
            <span className="rounded bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
              {matchCount} 处匹配
            </span>
          )}

          <button
            type="button"
            onClick={() => onToggleRead(item.id)}
            title={isRead ? '取消已读标记' : '标记为已读'}
            className={[
              'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
              isRead
                ? 'text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/10'
                : 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200',
            ].join(' ')}
          >
            {isRead ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
            <span>{isRead ? '已读' : '标为已读'}</span>
          </button>
        </div>
      </div>

      {/* Titles */}
      <div className="mb-3 space-y-1">
        <h2 className="text-base leading-snug font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onMarkRead(item.id)}
            className="inline-flex items-start gap-1.5 transition-colors hover:text-indigo-600 dark:hover:text-indigo-400"
          >
            <span>
              <HighlightText text={item.title_zh} plan={searchPlan} enabled={highlightEnabled} />
            </span>
            <ExternalLink className="mt-1 h-3.5 w-3.5 shrink-0 opacity-50 transition-opacity group-hover:opacity-100" />
          </a>
        </h2>
        <p className="font-mono text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
          <HighlightText text={item.title_orig} plan={searchPlan} enabled={highlightEnabled} />
        </p>
      </div>

      {/* TL;DR Points */}
      <ol className="mb-3 space-y-1.5 text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300">
        {item.tldr.map((point, index) => (
          <li key={index} className="flex items-start gap-2">
            <span className="mt-0.5 flex h-[1.6em] w-[1.6em] shrink-0 items-center justify-center rounded bg-zinc-100 font-mono text-[10px] font-semibold text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
              {index + 1}
            </span>
            <span>
              <HighlightText text={point} plan={searchPlan} enabled={highlightEnabled} />
            </span>
          </li>
        ))}
      </ol>

      {/* Why It Matters */}
      <div className="mb-3.5 flex items-start gap-2 rounded-lg border-l-2 border-indigo-500/80 bg-indigo-50/50 px-3 py-2 text-xs leading-relaxed text-zinc-700 dark:border-indigo-400/80 dark:bg-indigo-950/25 dark:text-zinc-200">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
        <p>
          <span className="font-semibold text-indigo-700 dark:text-indigo-300">学习价值：</span>
          <HighlightText text={item.why_it_matters} plan={searchPlan} enabled={highlightEnabled} />
        </p>
      </div>

      {/* Footer: Tags + Export Actions */}
      <div className="flex flex-col gap-2.5 border-t border-zinc-100 pt-3 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800/80">
        <div className="flex flex-wrap items-center gap-1.5">
          {item.tags.map((tag) => {
            const selected = activeTag === tag;
            return (
              <button
                key={tag}
                type="button"
                onClick={() => onSelectTag(tag)}
                className={[
                  'rounded-md px-2 py-0.5 font-mono text-[11px] transition-colors',
                  selected
                    ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                    : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700',
                ].join(' ')}
              >
                <HighlightText text={`#${tag}`} plan={searchPlan} enabled={highlightEnabled} />
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopyMd}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                <span className="text-emerald-600 dark:text-emerald-400">已复制 MD</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>复制 MD</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownloadMd}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Download className="h-3.5 w-3.5" />
            <span>下载 .md</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleBasket(item.id)}
            className={[
              'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors',
              inBasket
                ? 'bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400'
                : 'border border-indigo-200 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300 dark:hover:bg-indigo-500/20',
            ].join(' ')}
          >
            {inBasket ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            <span>{inBasket ? '已在导出篮' : '加入导出篮'}</span>
          </button>
        </div>
      </div>
    </article>
  );
}
