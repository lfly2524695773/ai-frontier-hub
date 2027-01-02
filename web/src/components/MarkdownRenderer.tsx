import { isValidElement, useMemo, useState, type ReactNode } from 'react';
import 'katex/dist/katex.min.css';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy } from 'lucide-react';
import { copyToClipboard } from '../utils/markdownExporter';
import { rehypeHeadingIds } from '../utils/markdownToc';
import { rehypeSearchHighlight } from '../utils/rehypeSearchHighlight';
import type { SectionSearchPlan } from '../utils/searchMatcher';

interface MarkdownRendererProps {
  content: string;
  className?: string;
  highlightPlan?: SectionSearchPlan | null;
  highlightEnabled?: boolean;
  /** Optional prefix to enable deterministic H2-H4 heading IDs for TOC navigation */
  headingIdPrefix?: string;
}

function extractPlainText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractPlainText).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

function extractLanguage(node: ReactNode): string {
  if (isValidElement<{ className?: string }>(node)) {
    const className = node.props.className ?? '';
    const match = className.match(/language-([a-zA-Z0-9_+-]+)/);
    if (match) return match[1];
  }
  return 'text';
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const rawCode = extractPlainText(children).replace(/\n$/, '');
  const lang = extractLanguage(children);

  const handleCopy = async () => {
    const ok = await copyToClipboard(rawCode);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <div className="group not-prose my-4 max-w-full overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/90">
      <div className="flex items-center justify-between border-b border-zinc-200/80 bg-zinc-100/70 px-3.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-900">
        <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {lang}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-200/80 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-500" />
              <span className="text-emerald-600 dark:text-emerald-400">已复制</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre className="max-w-full overflow-x-auto p-3.5 text-[13px] leading-relaxed">{children}</pre>
    </div>
  );
}

export function MarkdownRenderer({
  content,
  className = '',
  highlightPlan = null,
  highlightEnabled = false,
  headingIdPrefix,
}: MarkdownRendererProps) {
  const rehypePlugins = useMemo(() => {
    const base: Array<unknown> = [];
    if (headingIdPrefix !== undefined) {
      base.push([rehypeHeadingIds, { prefix: headingIdPrefix }]);
    }
    base.push(rehypeKatex, rehypeHighlight);
    if (highlightEnabled && highlightPlan && highlightPlan.compiled.isActive) {
      base.push([rehypeSearchHighlight, { plan: highlightPlan }]);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return base as any;
  }, [headingIdPrefix, highlightEnabled, highlightPlan]);

  return (
    <div
      className={[
        'prose prose-sm prose-zinc min-w-0 max-w-none break-words dark:prose-invert',
        'prose-headings:scroll-mt-20 prose-headings:font-semibold prose-headings:tracking-tight',
        'prose-a:break-words prose-a:text-indigo-600 prose-a:no-underline hover:prose-a:underline dark:prose-a:text-indigo-400',
        'prose-code:break-words prose-code:rounded prose-code:bg-zinc-100 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-mono prose-code:text-[0.86em] prose-code:font-normal prose-code:before:content-none prose-code:after:content-none dark:prose-code:bg-zinc-800/90',
        'prose-blockquote:border-l-indigo-500/70 prose-blockquote:bg-zinc-50 prose-blockquote:py-0.5 prose-blockquote:not-italic dark:prose-blockquote:bg-zinc-900/50',
        className,
      ].join(' ')}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={rehypePlugins}
        components={{
          pre({ children }) {
            return <CodeBlock>{children}</CodeBlock>;
          },
          a({ href, children, ...props }) {
            const isExternal = typeof href === 'string' && /^https?:\/\//i.test(href);
            return (
              <a
                href={href}
                target={isExternal ? '_blank' : undefined}
                rel={isExternal ? 'noopener noreferrer' : undefined}
                {...props}
              >
                {children}
              </a>
            );
          },
          table({ children, ...props }) {
            return (
              <div className="my-4 max-w-full overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
                <table className="my-0 w-full text-left text-xs" {...props}>
                  {children}
                </table>
              </div>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
