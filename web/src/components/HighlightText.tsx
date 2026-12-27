import { Fragment } from 'react';
import { findHighlightRanges, type SectionSearchPlan } from '../utils/searchMatcher';

interface HighlightTextProps {
  text: string;
  plan: SectionSearchPlan | null;
  enabled: boolean;
}

export function HighlightText({ text, plan, enabled }: HighlightTextProps) {
  if (!enabled || !plan || !plan.compiled.isActive) {
    return <>{text}</>;
  }

  const ranges = findHighlightRanges(text, plan);
  if (ranges.length === 0) {
    return <>{text}</>;
  }

  const parts: Array<{ value: string; highlighted: boolean }> = [];
  let cursor = 0;

  for (const range of ranges) {
    if (range.start > cursor) {
      parts.push({ value: text.slice(cursor, range.start), highlighted: false });
    }
    if (range.end > range.start) {
      parts.push({ value: text.slice(range.start, range.end), highlighted: true });
    }
    cursor = range.end;
  }

  if (cursor < text.length) {
    parts.push({ value: text.slice(cursor), highlighted: false });
  }

  return (
    <>
      {parts.map((part, idx) =>
        part.highlighted ? (
          <mark key={idx} className="search-highlight">
            {part.value}
          </mark>
        ) : (
          <Fragment key={idx}>{part.value}</Fragment>
        ),
      )}
    </>
  );
}
