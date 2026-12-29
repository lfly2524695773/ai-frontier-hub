import type { SearchMode } from '../types';

export interface MatchRange {
  start: number;
  end: number;
}

export type FuzzyTier = 'direct' | 'typo' | 'subsequence';

export interface CompiledSearch {
  mode: SearchMode;
  rawQuery: string;
  trimmedQuery: string;
  caseSensitive: boolean;
  isActive: boolean;
  error: string | null;
  tokens: string[];
  regexSource: string | null;
  regexFlags: string;
}

export interface SectionSearchPlan {
  compiled: CompiledSearch;
  /** Resolved fuzzy match tier per token so direct hits avoid noisy subsequence highlights. */
  tokenTiers: Record<string, FuzzyTier>;
}

export interface SearchEvaluation {
  matched: boolean;
  matchCount: number;
  plan: SectionSearchPlan | null;
}

const MAX_MATCHES_PER_BLOCK = 500;
const FUZZY_MAX_CHAR_GAP = 8;

/**
 * Compiles user search input according to the selected mode.
 */
export function compileSearch(
  query: string,
  mode: SearchMode,
  caseSensitive = false,
): CompiledSearch {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) {
    return {
      mode,
      rawQuery: query,
      trimmedQuery: '',
      caseSensitive,
      isActive: false,
      error: null,
      tokens: [],
      regexSource: null,
      regexFlags: '',
    };
  }

  if (mode === 'regex') {
    const flags = caseSensitive ? 'g' : 'gi';
    try {
      // Validate regex syntax without retaining stateful lastIndex
      new RegExp(trimmedQuery, flags);
      return {
        mode,
        rawQuery: query,
        trimmedQuery,
        caseSensitive,
        isActive: true,
        error: null,
        tokens: [],
        regexSource: trimmedQuery,
        regexFlags: flags,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : '无效的正则表达式';
      return {
        mode,
        rawQuery: query,
        trimmedQuery,
        caseSensitive,
        isActive: false,
        error: message,
        tokens: [],
        regexSource: null,
        regexFlags: flags,
      };
    }
  }

  if (mode === 'exact') {
    return {
      mode,
      rawQuery: query,
      trimmedQuery,
      caseSensitive,
      isActive: true,
      error: null,
      tokens: [trimmedQuery],
      regexSource: null,
      regexFlags: '',
    };
  }

  // Fuzzy mode: split by whitespace, deduplicate case-insensitively
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of trimmedQuery.split(/\s+/)) {
    const lower = part.toLowerCase();
    if (part && !seen.has(lower)) {
      seen.add(lower);
      tokens.push(part);
    }
  }

  return {
    mode,
    rawQuery: query,
    trimmedQuery,
    caseSensitive: false,
    isActive: tokens.length > 0,
    error: null,
    tokens,
    regexSource: null,
    regexFlags: '',
  };
}

/**
 * Sorts and merges overlapping or adjacent highlight ranges.
 */
export function mergeRanges(ranges: MatchRange[]): MatchRange[] {
  if (ranges.length <= 1) return ranges;
  const sorted = [...ranges].sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: MatchRange[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const last = merged[merged.length - 1];
    if (cur.start <= last.end) {
      if (cur.end > last.end) {
        last.end = cur.end;
      }
    } else {
      merged.push({ start: cur.start, end: cur.end });
    }
  }
  return merged;
}

function findDirectSubstringRanges(
  text: string,
  needle: string,
  caseSensitive: boolean,
): MatchRange[] {
  if (!needle || !text) return [];
  const haystack = caseSensitive ? text : text.toLowerCase();
  const target = caseSensitive ? needle : needle.toLowerCase();
  const ranges: MatchRange[] = [];
  let idx = 0;

  while (idx <= haystack.length - target.length && ranges.length < MAX_MATCHES_PER_BLOCK) {
    const found = haystack.indexOf(target, idx);
    if (found === -1) break;
    ranges.push({ start: found, end: found + target.length });
    idx = found + Math.max(1, target.length);
  }
  return ranges;
}

function findRegexRanges(text: string, source: string, flags: string): MatchRange[] {
  if (!text || !source) return [];
  const ranges: MatchRange[] = [];
  let re: RegExp;
  try {
    re = new RegExp(source, flags);
  } catch {
    return [];
  }

  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null && ranges.length < MAX_MATCHES_PER_BLOCK) {
    if (match[0].length === 0) {
      // Prevent infinite loop on zero-width matches such as ^, $, or a*
      re.lastIndex += 1;
      if (re.lastIndex > text.length) break;
      continue;
    }
    ranges.push({ start: match.index, end: match.index + match[0].length });
  }
  return ranges;
}

/**
 * Optimal String Alignment (Damerau-Levenshtein) distance with early exit threshold.
 */
function damerauLevenshtein(a: string, b: string, maxDist: number): number {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  const dp: number[][] = Array.from({ length: lenA + 1 }, () => new Array<number>(lenB + 1).fill(0));
  for (let i = 0; i <= lenA; i++) dp[i][0] = i;
  for (let j = 0; j <= lenB; j++) dp[0][j] = j;

  for (let i = 1; i <= lenA; i++) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= lenB; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }

  return dp[lenA][lenB];
}

/**
 * Typo-tolerant word matching for ASCII tokens (e.g. "gemimi" -> "gemini", "crontba" -> "crontab").
 */
function findTypoWordRanges(text: string, token: string): MatchRange[] {
  if (token.length < 4 || !/[a-z0-9]/i.test(token)) return [];
  const lowerToken = token.toLowerCase();
  const maxDist = lowerToken.length >= 7 ? 2 : 1;
  const wordRegex = /[-_.]/.test(lowerToken) ? /[A-Za-z0-9_.-]+/g : /[A-Za-z0-9]+/g;
  const ranges: MatchRange[] = [];

  let m: RegExpExecArray | null;
  while ((m = wordRegex.exec(text)) !== null && ranges.length < MAX_MATCHES_PER_BLOCK) {
    const word = m[0];
    if (Math.abs(word.length - lowerToken.length) > maxDist) continue;
    const dist = damerauLevenshtein(lowerToken, word.toLowerCase(), maxDist);
    if (dist <= maxDist) {
      ranges.push({ start: m.index, end: m.index + word.length });
    }
  }
  return ranges;
}

/**
 * Compact single-line subsequence fuzzy matcher (e.g. "uvsync" -> "uv sync", "g35fl" -> "gemini-3.5-flash-lite").
 */
function findCompactSubsequenceRanges(text: string, token: string): MatchRange[] {
  if (token.length < 2 || !text) return [];
  const q = token.toLowerCase();
  const maxSpan = Math.max(q.length * 4, q.length + 12);
  const ranges: MatchRange[] = [];

  let lineOffset = 0;
  const lines = text.split('\n');

  for (const line of lines) {
    const lineLower = line.toLowerCase();
    let searchFrom = 0;

    while (searchFrom < lineLower.length && ranges.length < MAX_MATCHES_PER_BLOCK) {
      const firstPos = lineLower.indexOf(q[0], searchFrom);
      if (firstPos === -1) break;

      // Forward scan with bounded gap
      let prev = firstPos;
      let matchedAll = true;
      for (let qi = 1; qi < q.length; qi++) {
        const nextPos = lineLower.indexOf(q[qi], prev + 1);
        if (
          nextPos === -1 ||
          nextPos - prev - 1 > FUZZY_MAX_CHAR_GAP ||
          nextPos - firstPos + 1 > maxSpan
        ) {
          matchedAll = false;
          break;
        }
        prev = nextPos;
      }

      if (!matchedAll) {
        searchFrom = firstPos + 1;
        continue;
      }

      // Backward tighten from `prev` to find the tightest character indices
      const endPos = prev;
      const positions = new Array<number>(q.length);
      positions[q.length - 1] = endPos;
      let cursor = endPos - 1;
      for (let qi = q.length - 2; qi >= 0; qi--) {
        while (cursor >= firstPos && lineLower[cursor] !== q[qi]) {
          cursor--;
        }
        positions[qi] = cursor;
        cursor--;
      }

      // Convert character indices into contiguous highlight runs
      let runStart = positions[0];
      let runEnd = positions[0] + 1;
      for (let i = 1; i < positions.length; i++) {
        if (positions[i] === runEnd) {
          runEnd += 1;
        } else {
          ranges.push({ start: lineOffset + runStart, end: lineOffset + runEnd });
          runStart = positions[i];
          runEnd = positions[i] + 1;
        }
      }
      ranges.push({ start: lineOffset + runStart, end: lineOffset + runEnd });

      searchFrom = endPos + 1;
    }

    lineOffset += line.length + 1;
  }

  return ranges;
}

/**
 * Produces visible-text approximation of Markdown (preserving code block content verbatim)
 * so exact/regex/fuzzy search matches what users actually see on screen.
 */
export function toSearchableMarkdownText(markdown: string): string {
  const lines = markdown.split('\n');
  const out: string[] = [];
  let inFence = false;

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    // Skip table alignment separator rows like | :--- | :--- |
    if (/^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line)) {
      continue;
    }
    // Skip horizontal rules like ---, ***, ___
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      continue;
    }
    const isHeading = /^#{1,6}\s+/.test(line);
    let cleaned = line.replace(/^#{1,6}\s+/, '').replace(/^>\s?/, '');
    if (!isHeading) {
      cleaned = cleaned.replace(/^\s*[-*+]\s+/, '').replace(/^\s*\d+\.\s+/, '');
    }
    cleaned = cleaned
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/^\s*\|\s*/, '')
      .replace(/\s*\|\s*$/, '')
      .replace(/\s*\|\s*/g, ' ');
    out.push(cleaned);
  }

  return out.join('\n');
}

/**
 * Evaluates whether a list of visible text fields matches the compiled search and returns
 * a per-item highlight plan + exact highlight match count across all fields.
 */
export function evaluateFieldsSearch(
  fields: string[],
  compiled: CompiledSearch,
): SearchEvaluation {
  if (!compiled.isActive) {
    return { matched: true, matchCount: 0, plan: null };
  }

  const nonEmptyFields = fields.filter((f) => f.length > 0);
  if (nonEmptyFields.length === 0) {
    return { matched: false, matchCount: 0, plan: null };
  }

  if (compiled.mode === 'exact') {
    let matchCount = 0;
    for (const field of nonEmptyFields) {
      matchCount += findDirectSubstringRanges(field, compiled.trimmedQuery, compiled.caseSensitive).length;
    }
    if (matchCount === 0) {
      return { matched: false, matchCount: 0, plan: null };
    }
    return {
      matched: true,
      matchCount,
      plan: { compiled, tokenTiers: {} },
    };
  }

  if (compiled.mode === 'regex' && compiled.regexSource) {
    let matchCount = 0;
    for (const field of nonEmptyFields) {
      matchCount += findRegexRanges(field, compiled.regexSource, compiled.regexFlags).length;
    }
    if (matchCount === 0) {
      return { matched: false, matchCount: 0, plan: null };
    }
    return {
      matched: true,
      matchCount,
      plan: { compiled, tokenTiers: {} },
    };
  }

  // Fuzzy mode: every token must match at least one field via its highest available tier
  const tokenTiers: Record<string, FuzzyTier> = {};

  for (const token of compiled.tokens) {
    let matchedDirect = false;
    for (const field of nonEmptyFields) {
      if (findDirectSubstringRanges(field, token, false).length > 0) {
        matchedDirect = true;
        break;
      }
    }
    if (matchedDirect) {
      tokenTiers[token] = 'direct';
      continue;
    }

    let matchedTypo = false;
    for (const field of nonEmptyFields) {
      if (findTypoWordRanges(field, token).length > 0) {
        matchedTypo = true;
        break;
      }
    }
    if (matchedTypo) {
      tokenTiers[token] = 'typo';
      continue;
    }

    let matchedSubseq = false;
    for (const field of nonEmptyFields) {
      if (findCompactSubsequenceRanges(field, token).length > 0) {
        matchedSubseq = true;
        break;
      }
    }
    if (matchedSubseq) {
      tokenTiers[token] = 'subsequence';
      continue;
    }

    return { matched: false, matchCount: 0, plan: null };
  }

  const plan: SectionSearchPlan = { compiled, tokenTiers };
  let matchCount = 0;
  for (const field of nonEmptyFields) {
    matchCount += findHighlightRanges(field, plan).length;
  }

  return {
    matched: true,
    matchCount,
    plan,
  };
}

/**
 * Evaluates whether a Markdown section (title + markdown body) matches the compiled search
 * and returns a per-section highlight plan + match count.
 */
export function evaluateSectionSearch(
  title: string,
  content: string,
  compiled: CompiledSearch,
): SearchEvaluation {
  if (!compiled.isActive) {
    return { matched: true, matchCount: 0, plan: null };
  }
  return evaluateFieldsSearch([title, toSearchableMarkdownText(content)], compiled);
}

/**
 * Finds sorted, non-overlapping highlight ranges in a piece of visible text
 * using the compiled search (and optional section-resolved fuzzy tiers).
 */
export function findHighlightRanges(
  text: string,
  plan: SectionSearchPlan | null,
): MatchRange[] {
  if (!text || !plan || !plan.compiled.isActive) return [];
  const { compiled, tokenTiers } = plan;

  if (compiled.mode === 'exact') {
    return findDirectSubstringRanges(text, compiled.trimmedQuery, compiled.caseSensitive);
  }

  if (compiled.mode === 'regex' && compiled.regexSource) {
    return findRegexRanges(text, compiled.regexSource, compiled.regexFlags);
  }

  const ranges: MatchRange[] = [];
  for (const token of compiled.tokens) {
    const tier = tokenTiers[token] ?? 'direct';
    if (tier === 'direct') {
      ranges.push(...findDirectSubstringRanges(text, token, false));
    } else if (tier === 'typo') {
      ranges.push(...findTypoWordRanges(text, token));
    } else {
      ranges.push(...findCompactSubsequenceRanges(text, token));
    }
  }

  return mergeRanges(ranges);
}
