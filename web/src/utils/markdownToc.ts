export interface TocHeading {
  id: string;
  level: 2 | 3 | 4;
  text: string;
}

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\$([^$]+)\$/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function createHeadingSlugger(prefix = '') {
  const seen = new Map<string, number>();

  return (rawText: string): string => {
    const cleaned = rawText
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-');
    const base = cleaned || 'section';
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const unique = count === 0 ? base : `${base}-${count + 1}`;
    return prefix ? `${prefix}${unique}` : unique;
  };
}

/**
 * Extracts H2-H4 headings from raw Markdown (ignoring fenced code blocks)
 * with deterministic IDs matching rehypeHeadingIds.
 */
export function extractMarkdownHeadings(markdown: string, idPrefix = ''): TocHeading[] {
  const headings: TocHeading[] = [];
  const slugify = createHeadingSlugger(idPrefix);
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let fenceChar: '`' | '~' | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0] as '`' | '~';
      if (fenceChar === null) {
        fenceChar = ch;
      } else if (fenceChar === ch) {
        fenceChar = null;
      }
      continue;
    }

    if (fenceChar !== null) continue;

    const match = line.match(/^(#{2,4})\s+(.+?)(?:\s+#+\s*)?$/);
    if (!match) continue;

    const level = match[1].length as 2 | 3 | 4;
    const text = stripInlineMarkdown(match[2]);
    if (!text) continue;

    headings.push({
      id: slugify(text),
      level,
      text,
    });
  }

  return headings;
}

function collectHastText(node: HastNode): string {
  if (node.type === 'text' && typeof node.value === 'string') {
    return node.value;
  }
  if (!Array.isArray(node.children)) return '';
  return node.children.map(collectHastText).join('');
}

export interface RehypeHeadingIdsOptions {
  prefix?: string;
}

/**
 * Rehype plugin that assigns deterministic IDs to h2/h3/h4 elements.
 * Must run before rehypeKatex and rehypeSearchHighlight so plain heading text
 * matches extractMarkdownHeadings identically.
 */
export function rehypeHeadingIds(options: RehypeHeadingIdsOptions = {}) {
  const prefix = options.prefix ?? '';

  return (tree: HastNode) => {
    const slugify = createHeadingSlugger(prefix);

    const visit = (node: HastNode) => {
      if (
        node.type === 'element' &&
        (node.tagName === 'h2' || node.tagName === 'h3' || node.tagName === 'h4')
      ) {
        const plain = collectHastText(node).replace(/\s+/g, ' ').trim();
        if (plain) {
          node.properties = node.properties ?? {};
          node.properties.id = slugify(plain);
        }
        return;
      }

      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          visit(child);
        }
      }
    };

    visit(tree);
  };
}
