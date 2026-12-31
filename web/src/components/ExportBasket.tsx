import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileText,
  Trash2,
  X,
} from 'lucide-react';
import type { FeedItem } from '../types';
import {
  CATEGORY_META,
  buildDigestFilename,
  copyToClipboard,
  downloadMarkdownFile,
  formatDigestMarkdown,
} from '../utils/markdownExporter';

interface ExportBasketProps {
  items: FeedItem[];
  onRemoveItem: (id: string) => void;
  onClearBasket: () => void;
}

export function ExportBasket({ items, onRemoveItem, onClearBasket }: ExportBasketProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (items.length > 0) {
      document.body.dataset.exportBasket = 'open';
    } else {
      delete document.body.dataset.exportBasket;
    }
    return () => {
      delete document.body.dataset.exportBasket;
    };
  }, [items.length]);

  if (items.length === 0) return null;

  const handleBatchCopy = async () => {
    const md = formatDigestMarkdown(items);
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleBatchDownload = () => {
    const md = formatDigestMarkdown(items);
    downloadMarkdownFile(md, buildDigestFilename());
  };

  return (
    <aside
      aria-label="批量导出篮子"
      className="fixed right-4 bottom-4 z-40 w-[calc(100vw-2rem)] max-w-md sm:right-6 sm:bottom-6"
    >
      <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white/95 shadow-xl shadow-zinc-900/10 backdrop-blur-md dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:shadow-black/40">
        {expanded && (
          <div className="border-b border-zinc-200 dark:border-zinc-800">
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                待合并导出列表（含自动 TOC 目录）
              </span>
              <button
                type="button"
                onClick={onClearBasket}
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
              >
                <Trash2 className="h-3 w-3" />
                <span>清空</span>
              </button>
            </div>
            <ul className="max-h-60 divide-y divide-zinc-100 overflow-y-auto px-2 pb-2 dark:divide-zinc-800/80">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-2 rounded-lg px-2 py-2 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">
                      {item.title_zh}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                      {CATEGORY_META[item.category].shortLabel} · {item.published_at}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveItem(item.id)}
                    aria-label={`移出 ${item.title_zh}`}
                    className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-700 dark:hover:text-zinc-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Action Bar */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-600 font-mono text-xs font-bold text-white dark:bg-indigo-500">
              {items.length}
            </span>
            <div className="leading-tight">
              <div className="flex items-center gap-1 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <FileText className="h-3.5 w-3.5 text-indigo-500" />
                <span>导出篮子</span>
              </div>
              <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
                Notebook RAG 格式
              </span>
            </div>
            {expanded ? (
              <ChevronDown className="h-4 w-4 text-zinc-400" />
            ) : (
              <ChevronUp className="h-4 w-4 text-zinc-400" />
            )}
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleBatchCopy}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400">已复制</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>复制</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleBatchDownload}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400"
            >
              <Download className="h-3.5 w-3.5" />
              <span>合并导出 .md</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
