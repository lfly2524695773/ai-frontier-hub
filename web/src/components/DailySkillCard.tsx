import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Info,
  KeyRound,
  Layers,
  ListChecks,
  Play,
  Sparkles,
  Tv,
  UserRound,
} from 'lucide-react';
import type { DailySkillItem, SkillPlatform } from '../types';
import { copyToClipboard, formatSkillMarkdown } from '../utils/markdownExporter';
import type { SectionSearchPlan } from '../utils/searchMatcher';
import { HighlightText } from './HighlightText';
import { TimestampLinkedText } from './TimestampLinkedText';

interface DailySkillCardProps {
  item: DailySkillItem;
  isLearned: boolean;
  activeTag: string | null;
  activeCreator: string | null;
  searchPlan?: SectionSearchPlan | null;
  highlightEnabled?: boolean;
  matchCount?: number;
  hasBreakdownMatch?: boolean;
  onToggleLearned: (id: string) => void;
  onSelectTag: (tag: string) => void;
  onSelectCreator: (creator: string) => void;
}

const PLATFORM_META: Record<
  SkillPlatform,
  {
    label: string;
    badgeClass: string;
    icon: typeof Play;
  }
> = {
  youtube: {
    label: 'YouTube',
    badgeClass:
      'bg-red-50 text-red-700 ring-red-600/20 dark:bg-red-500/15 dark:text-red-300 dark:ring-red-400/25',
    icon: Play,
  },
  bilibili: {
    label: 'B 站',
    badgeClass:
      'bg-sky-50 text-sky-700 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/25',
    icon: Tv,
  },
};

function getScoreBadgeClass(score: number): string {
  if (score >= 90) {
    return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25';
  }
  return 'bg-indigo-50 text-indigo-700 ring-indigo-600/20 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-400/25';
}

export function DailySkillCard({
  item,
  isLearned,
  activeTag,
  activeCreator,
  searchPlan = null,
  highlightEnabled = false,
  matchCount = 0,
  hasBreakdownMatch = false,
  onToggleLearned,
  onSelectTag,
  onSelectCreator,
}: DailySkillCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyMd = async () => {
    const ok = await copyToClipboard(formatSkillMarkdown(item));
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    }
  };

  const creatorSelected =
    activeCreator !== null &&
    activeCreator.toLowerCase() === item.creator.toLowerCase();

  const platformMeta = PLATFORM_META[item.platform];
  const PlatformIcon = platformMeta.icon;
  const contentBasis = item.breakdown.content_basis;
  const isGeminiVideo = contentBasis === 'gemini_video';
  const isMetadataOnly = contentBasis === 'metadata_only';
  const fallbackReason = item.breakdown.fallback_reason?.trim() || null;
  const fallbackSourceLabel = isMetadataOnly ? '简介大纲' : '字幕';
  const showOrigTitle =
    item.title_orig.trim().toLowerCase() !== item.title_zh.trim().toLowerCase();

  return (
    <article
      className={[
        'group rounded-xl border bg-white p-4 transition-all sm:p-5 dark:bg-zinc-900/55',
        isLearned
          ? 'border-zinc-200/70 opacity-70 hover:opacity-100 dark:border-zinc-800/60'
          : 'border-zinc-200/90 shadow-2xs hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700',
      ].join(' ')}
    >
      {/* Zone A: Top Meta Row */}
      <div className="mb-2.5 flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
          <span
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${platformMeta.badgeClass}`}
          >
            <PlatformIcon className="h-3 w-3" />
            <HighlightText text={platformMeta.label} plan={searchPlan} enabled={highlightEnabled} />
          </span>

          <button
            type="button"
            onClick={() => onSelectCreator(item.creator)}
            title={
              creatorSelected
                ? '点击取消按该创作者筛选'
                : `点击筛选创作者「${item.creator}」的全部精选`
            }
            aria-pressed={creatorSelected}
            className={[
              'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium transition-colors',
              creatorSelected
                ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                : 'text-zinc-700 hover:bg-zinc-100 hover:text-indigo-600 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-indigo-400',
            ].join(' ')}
          >
            <UserRound
              className={
                creatorSelected ? 'h-3 w-3 text-white/90' : 'h-3 w-3 text-zinc-400'
              }
            />
            <HighlightText text={item.creator} plan={searchPlan} enabled={highlightEnabled} />
          </button>

          <span className="text-zinc-300 dark:text-zinc-700">·</span>

          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
            <Clock className="h-3 w-3" />
            <span>{item.duration_str}</span>
          </span>

          <span className="text-zinc-300 dark:text-zinc-700">·</span>

          <time className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
            发布 {item.published_at}
          </time>

          <span
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ring-1 ring-inset ${getScoreBadgeClass(item.score)}`}
            title="Gemini 结合个人画像的匹配与含金量评分"
          >
            <Award className="h-3 w-3" />
            <span>{item.score} 分</span>
          </span>

          {item.matched_goal && (
            <span className="hidden rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] text-zinc-600 sm:inline-flex dark:border-zinc-700/80 dark:bg-zinc-800/70 dark:text-zinc-300">
              <HighlightText
                text={item.matched_goal}
                plan={searchPlan}
                enabled={highlightEnabled}
              />
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {searchPlan?.compiled.isActive && matchCount > 0 && (
            <span className="rounded bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
              {matchCount} 处匹配
            </span>
          )}

          <button
            type="button"
            onClick={() => onToggleLearned(item.id)}
            title={isLearned ? '取消已学标记' : '标记为已学'}
            className={[
              'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
              isLearned
                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25'
                : 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200',
            ].join(' ')}
          >
            {isLearned ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <Circle className="h-3.5 w-3.5" />
            )}
            <span>{isLearned ? '已学' : '标记已学'}</span>
          </button>
        </div>
      </div>

      {/* Zone A: Titles */}
      <div className="mb-3 space-y-1">
        <h3 className="text-base leading-snug font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-start gap-1.5 transition-colors hover:text-indigo-600 dark:hover:text-indigo-400"
          >
            <span className={isLearned ? 'line-through decoration-zinc-400/70' : ''}>
              <HighlightText text={item.title_zh} plan={searchPlan} enabled={highlightEnabled} />
            </span>
            <ExternalLink className="mt-1 h-3.5 w-3.5 shrink-0 opacity-50 transition-opacity group-hover:opacity-100" />
          </a>
        </h3>
        {showOrigTitle && (
          <p className="font-mono text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            <HighlightText text={item.title_orig} plan={searchPlan} enabled={highlightEnabled} />
          </p>
        )}
      </div>

      {/* Zone A: Why For You */}
      <div className="mb-3.5 flex items-start gap-2 rounded-lg border-l-2 border-indigo-500/80 bg-indigo-50/50 px-3 py-2 text-xs leading-relaxed text-zinc-700 dark:border-indigo-400/80 dark:bg-indigo-950/25 dark:text-zinc-200">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
        <p>
          <span className="font-semibold text-indigo-700 dark:text-indigo-300">推荐理由：</span>
          <HighlightText text={item.why_for_you} plan={searchPlan} enabled={highlightEnabled} />
        </p>
      </div>

      {/* Zone A: 3 Core Highlights */}
      <ol className="mb-3.5 space-y-1.5 text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300">
        {item.highlights.map((point, index) => (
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

      {/* Zone A: Tags & Primary Action Row */}
      <div className="flex flex-col gap-2.5 border-t border-zinc-100 pt-3 lg:flex-row lg:items-center lg:justify-between dark:border-zinc-800/80">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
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

        <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
          {!expanded && fallbackReason && (
            <span
              title={fallbackReason}
              className="inline-flex items-center gap-1 rounded-md border border-amber-200/90 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
            >
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span>已降级</span>
            </span>
          )}

          <button
            type="button"
            onClick={handleCopyMd}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                <span className="text-emerald-600 dark:text-emerald-400">已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>复制笔记 (MD)</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className={[
              'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
              expanded
                ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-200'
                : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700/80 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:bg-zinc-800',
            ].join(' ')}
          >
            <BookOpenCheck className="h-3.5 w-3.5" />
            <span>{expanded ? '收起实战拆解' : '展开 3 分钟实战拆解'}</span>
            {!expanded && hasBreakdownMatch && (
              <span className="rounded bg-amber-100 px-1 py-0.2 text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                含命中
              </span>
            )}
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <span>前往原视频学习</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Zone B: Collapsible 3-Minute Practical Breakdown (hidden by default) */}
      {expanded && (
        <div className="mt-4 space-y-4 rounded-xl border border-zinc-200/80 bg-zinc-50/80 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
          {/* Content Basis Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/70 pb-2.5 dark:border-zinc-800">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100">
              <FileText className="h-3.5 w-3.5 text-indigo-500" />
              <span>3 分钟实战拆解</span>
            </span>

            {isGeminiVideo ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200/90 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                <Sparkles className="h-3 w-3 shrink-0" />
                <span>Gemini 原生视频理解</span>
              </span>
            ) : isMetadataOnly ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-200/90 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                <Info className="h-3 w-3 shrink-0" />
                <span>基于简介大纲整理</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200/90 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                <CheckCircle2 className="h-3 w-3 shrink-0" />
                <span>基于原视频字幕提炼</span>
              </span>
            )}
          </div>

          {fallbackReason && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200/80 bg-amber-50/80 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                {fallbackReason}（当前基于{fallbackSourceLabel}整理）
              </span>
            </div>
          )}

          {isMetadataOnly && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200/70 bg-amber-50/60 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/25 dark:bg-amber-950/25 dark:text-amber-200">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {item.breakdown.basis_notice || '仅基于标题与简介大纲整理，完整实操细节请查看原视频'}
              </span>
            </div>
          )}

          {/* Core Workflow */}
          <section className="space-y-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
              <ListChecks className="h-3.5 w-3.5 text-indigo-500" />
              <span>核心技巧与实操步骤</span>
            </h4>
            {item.breakdown.core_workflow.length > 0 ? (
              <ol className="space-y-1.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                {item.breakdown.core_workflow.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-0.5 flex h-[1.6em] w-[1.6em] shrink-0 items-center justify-center rounded-full bg-indigo-100 font-mono text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                      {idx + 1}
                    </span>
                    <span>
                      <TimestampLinkedText
                        text={step}
                        itemId={item.id}
                        url={item.url}
                        platform={item.platform}
                        durationSec={item.duration_sec}
                        plan={searchPlan}
                        enabled={highlightEnabled}
                      />
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                原视频简介未展开具体操作步骤，为避免脑补失真已留白，请点击上方按钮直接观看原视频实操演示。
              </p>
            )}
          </section>

          {/* Key Takeaways */}
          {item.breakdown.key_takeaways.length > 0 && (
            <section className="space-y-2">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                <KeyRound className="h-3.5 w-3.5 text-amber-500" />
                <span>关键工具 / Prompt / 架构要点</span>
              </h4>
              <ul className="space-y-1.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                {item.breakdown.key_takeaways.map((point, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500/80" />
                    <span>
                      <TimestampLinkedText
                        text={point}
                        itemId={item.id}
                        url={item.url}
                        platform={item.platform}
                        durationSec={item.duration_sec}
                        plan={searchPlan}
                        enabled={highlightEnabled}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Prerequisites */}
          {item.breakdown.prerequisites.length > 0 && (
            <section className="space-y-2">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                <Layers className="h-3.5 w-3.5 text-emerald-500" />
                <span>前置知识与环境准备</span>
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {item.breakdown.prerequisites.map((req, idx) => (
                  <span
                    key={idx}
                    className="rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[11px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                  >
                    <HighlightText text={req} plan={searchPlan} enabled={highlightEnabled} />
                  </span>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </article>
  );
}
