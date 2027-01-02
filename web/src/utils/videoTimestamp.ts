import type { SkillPlatform } from '../types';

export interface TimestampContext {
  url: string;
  platform: SkillPlatform;
  durationSec?: number | null;
}

export interface TextSegment {
  type: 'text';
  text: string;
}

export interface TimestampSegment {
  type: 'timestamp';
  /** Original matched text (e.g. "01:04", "1:01:45", or "04:06 - 08:50") */
  text: string;
  /** Start timestamp label used for tooltip (e.g. "04:06" for "04:06 - 08:50") */
  startLabel: string;
  /** Exact jump target in seconds (start timestamp for ranges) */
  seconds: number;
  /** Platform-specific timestamped video URL */
  href: string;
}

export type TimestampToken = TextSegment | TimestampSegment;

// Matches H:MM:SS / HH:MM:SS (minutes & seconds 00-59) or MM:SS (zero-padded 2-digit minutes, seconds 00-59)
const SINGLE_TIME_PATTERN = '(?:\\d{1,2}:[0-5]\\d:[0-5]\\d|\\d{2}:[0-5]\\d)';

// Negative lookbehind/lookahead avoids matching ratios (1:1), ports/IPs (192.168.10.20:50),
// ISO timestamps (T21:49:59Z), or malformed colon-separated sequences (01:02:99, 12:34:56:78).
const TIMESTAMP_TOKEN_RE = new RegExp(
  `(?<![0-9A-Za-z_:./])(${SINGLE_TIME_PATTERN})(?:\\s*[-–—~]\\s*(${SINGLE_TIME_PATTERN}))?(?![0-9A-Za-z_:])`,
  'g',
);

const HMS_RE = /^(\d{1,2}):([0-5]\d):([0-5]\d)$/;
const MS_RE = /^(\d{2}):([0-5]\d)$/;

/**
 * Parses a validated single timestamp string ("MM:SS", "H:MM:SS", or "HH:MM:SS") into seconds.
 */
export function parseTimestampToSeconds(raw: string): number | null {
  const trimmed = raw.trim();
  const hmsMatch = HMS_RE.exec(trimmed);
  if (hmsMatch) {
    const hours = Number(hmsMatch[1]);
    const minutes = Number(hmsMatch[2]);
    const seconds = Number(hmsMatch[3]);
    return hours * 3600 + minutes * 60 + seconds;
  }

  const msMatch = MS_RE.exec(trimmed);
  if (msMatch) {
    const minutes = Number(msMatch[1]);
    const seconds = Number(msMatch[2]);
    return minutes * 60 + seconds;
  }

  return null;
}

function isTimestampWithinDuration(
  seconds: number,
  durationSec?: number | null,
): boolean {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return false;
  }
  if (
    typeof durationSec === 'number' &&
    Number.isFinite(durationSec) &&
    durationSec > 0 &&
    seconds >= durationSec
  ) {
    return false;
  }
  return true;
}

/**
 * Safely builds a platform-specific timestamp jump URL using the standard URL API.
 * - YouTube:  ?t=<seconds>s
 * - Bilibili: ?t=<seconds> (preserves existing params such as p=2)
 */
export function buildTimestampUrl(
  baseUrl: string,
  platform: SkillPlatform,
  seconds: number,
): string | null {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  const trimmed = baseUrl.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const safeSeconds = Math.floor(seconds);
  if (platform === 'youtube') {
    parsed.searchParams.set('t', `${safeSeconds}s`);
  } else if (platform === 'bilibili') {
    parsed.searchParams.set('t', String(safeSeconds));
  } else {
    return null;
  }

  return parsed.toString();
}

/**
 * Splits plain text into alternating plain text segments and clickable timestamp tokens.
 * Out-of-bounds timestamps or invalid URLs gracefully degrade to plain text without fragmenting adjacent text.
 */
export function tokenizeTimestamps(
  text: string,
  context: TimestampContext,
): TimestampToken[] {
  if (!text) return [];

  const tokens: TimestampToken[] = [];
  const regex = new RegExp(TIMESTAMP_TOKEN_RE.source, 'g');
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const rawText = match[0];
    const startLabel = match[1];
    const seconds = parseTimestampToSeconds(startLabel);
    if (seconds === null || !isTimestampWithinDuration(seconds, context.durationSec)) {
      continue;
    }

    const href = buildTimestampUrl(context.url, context.platform, seconds);
    if (!href) {
      continue;
    }

    if (match.index > lastIndex) {
      tokens.push({
        type: 'text',
        text: text.slice(lastIndex, match.index),
      });
    }

    tokens.push({
      type: 'timestamp',
      text: rawText,
      startLabel,
      seconds,
      href,
    });

    lastIndex = match.index + rawText.length;
  }

  if (lastIndex < text.length) {
    tokens.push({
      type: 'text',
      text: text.slice(lastIndex),
    });
  }

  return tokens;
}

/**
 * Replaces valid timestamps in-place with Markdown hyperlinks while leaving surrounding brackets untouched.
 * Example: "（04:06 - 08:50）" -> "（[04:06 - 08:50](https://www.youtube.com/watch?v=...&t=246s)）"
 */
export function linkifyTimestampsMarkdown(
  text: string,
  context: TimestampContext,
): string {
  if (!text) return text;
  const tokens = tokenizeTimestamps(text, context);
  if (tokens.length === 0) return text;
  return tokens
    .map((token) =>
      token.type === 'timestamp' ? `[${token.text}](${token.href})` : token.text,
    )
    .join('');
}
