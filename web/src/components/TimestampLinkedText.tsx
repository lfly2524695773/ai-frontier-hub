import { Play } from 'lucide-react';
import type { SkillPlatform } from '../types';
import type { SectionSearchPlan } from '../utils/searchMatcher';
import { tokenizeTimestamps } from '../utils/videoTimestamp';
import { HighlightText } from './HighlightText';

interface TimestampLinkedTextProps {
  text: string;
  itemId: string;
  url: string;
  platform: SkillPlatform;
  durationSec?: number | null;
  plan: SectionSearchPlan | null;
  enabled: boolean;
}

export function TimestampLinkedText({
  text,
  itemId,
  url,
  platform,
  durationSec,
  plan,
  enabled,
}: TimestampLinkedTextProps) {
  const tokens = tokenizeTimestamps(text, { url, platform, durationSec });

  if (tokens.length === 0) {
    return null;
  }

  if (tokens.length === 1 && tokens[0].type === 'text') {
    return <HighlightText text={tokens[0].text} plan={plan} enabled={enabled} />;
  }

  // Named target tries to reuse the same video tab per item. Intentionally omit
  // rel="noopener noreferrer" because HTML spec forces a new anonymous tab when noopener
  // is present (strict COOP headers on YouTube/Bilibili may still fall back to a new tab).
  const targetName = `skill-video-${itemId}`;

  return (
    <>
      {tokens.map((token, idx) => {
        if (token.type === 'text') {
          return (
            <HighlightText
              key={idx}
              text={token.text}
              plan={plan}
              enabled={enabled}
            />
          );
        }

        return (
          <a
            key={idx}
            href={token.href}
            target={targetName}
            title={`跳转到 ${token.startLabel} 观看`}
            className="inline-flex items-center gap-0.5 rounded-md bg-indigo-50 px-1.5 py-0.5 align-baseline font-mono text-[11px] leading-none font-medium text-indigo-700 ring-1 ring-inset ring-indigo-600/20 transition-colors hover:bg-indigo-100 hover:text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-400/25 dark:hover:bg-indigo-500/25 dark:hover:text-indigo-200"
          >
            <Play className="h-2.5 w-2.5 shrink-0 fill-current" aria-hidden="true" />
            <span>
              <HighlightText text={token.text} plan={plan} enabled={enabled} />
            </span>
          </a>
        );
      })}
    </>
  );
}
