import { findHighlightRanges, type SectionSearchPlan } from './searchMatcher';

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

interface TextSegment {
  parent: HastNode;
  node: HastNode;
  start: number;
  end: number;
}

const SKIP_TAGS = new Set(['script', 'style', 'svg', 'math', 'mark', 'annotation']);

const BLOCK_TAGS = new Set([
  'p',
  'li',
  'td',
  'th',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
  'div',
  'dt',
  'dd',
  'figcaption',
]);

function hasSkippedClass(node: HastNode): boolean {
  const cls = node.properties?.className;
  if (!cls) return false;
  const list = Array.isArray(cls) ? cls : typeof cls === 'string' ? cls.split(/\s+/) : [];
  return list.some(
    (item) =>
      item === 'katex' ||
      item === 'katex-display' ||
      item === 'katex-mathml' ||
      item === 'katex-html',
  );
}

function shouldSkipElement(node: HastNode): boolean {
  if (node.type !== 'element') return false;
  if (node.tagName && SKIP_TAGS.has(node.tagName)) return true;
  return hasSkippedClass(node);
}

function isBlockElement(node: HastNode): boolean {
  return node.type === 'element' && typeof node.tagName === 'string' && BLOCK_TAGS.has(node.tagName);
}

/**
 * Collects inline text nodes belonging to a single block container (crossing inline tags
 * like <code>, <strong>, and highlight.js <span> tokens, while stopping at nested blocks).
 */
function collectInlineTextSegments(
  container: HastNode,
  segments: TextSegment[],
  offsetRef: { value: number },
  isRootCall: boolean,
): void {
  if (!container.children) return;

  for (const child of container.children) {
    if (child.type === 'text' && typeof child.value === 'string' && child.value.length > 0) {
      const start = offsetRef.value;
      const end = start + child.value.length;
      segments.push({ parent: container, node: child, start, end });
      offsetRef.value = end;
    } else if (child.type === 'element') {
      if (shouldSkipElement(child)) continue;
      if (!isRootCall && isBlockElement(child)) continue;
      if (isRootCall && isBlockElement(child)) continue;
      collectInlineTextSegments(child, segments, offsetRef, false);
    }
  }
}

function highlightContainer(container: HastNode, plan: SectionSearchPlan): void {
  const segments: TextSegment[] = [];
  collectInlineTextSegments(container, segments, { value: 0 }, true);
  if (segments.length === 0) return;

  const fullText = segments.map((s) => s.node.value ?? '').join('');
  const ranges = findHighlightRanges(fullText, plan);
  if (ranges.length === 0) return;

  const replacements = new Map<HastNode, HastNode[]>();
  const affectedParents = new Set<HastNode>();

  let rangeIdx = 0;

  for (const seg of segments) {
    const text = seg.node.value ?? '';
    while (rangeIdx < ranges.length && ranges[rangeIdx].end <= seg.start) {
      rangeIdx++;
    }
    if (rangeIdx >= ranges.length || ranges[rangeIdx].start >= seg.end) {
      continue;
    }

    const parts: HastNode[] = [];
    let localCursor = 0;
    let r = rangeIdx;

    while (r < ranges.length && ranges[r].start < seg.end) {
      const overlapStart = Math.max(seg.start, ranges[r].start) - seg.start;
      const overlapEnd = Math.min(seg.end, ranges[r].end) - seg.start;

      if (overlapStart > localCursor) {
        parts.push({ type: 'text', value: text.slice(localCursor, overlapStart) });
      }
      if (overlapEnd > overlapStart) {
        parts.push({
          type: 'element',
          tagName: 'mark',
          properties: { className: ['search-highlight'] },
          children: [{ type: 'text', value: text.slice(overlapStart, overlapEnd) }],
        });
      }
      localCursor = overlapEnd;

      if (ranges[r].end <= seg.end) {
        r++;
      } else {
        break;
      }
    }

    if (localCursor < text.length) {
      parts.push({ type: 'text', value: text.slice(localCursor) });
    }

    if (parts.length > 0) {
      replacements.set(seg.node, parts);
      affectedParents.add(seg.parent);
    }
  }

  for (const parent of affectedParents) {
    if (!parent.children) continue;
    const nextChildren: HastNode[] = [];
    for (const child of parent.children) {
      const replaced = replacements.get(child);
      if (replaced) {
        nextChildren.push(...replaced);
      } else {
        nextChildren.push(child);
      }
    }
    parent.children = nextChildren;
  }
}

function walkTree(node: HastNode, plan: SectionSearchPlan): void {
  if (shouldSkipElement(node)) return;

  if (node.type === 'root' || isBlockElement(node)) {
    highlightContainer(node, plan);
  }

  if (!node.children) return;
  for (const child of node.children) {
    if (child.type === 'element' && !shouldSkipElement(child)) {
      walkTree(child, plan);
    }
  }
}

/**
 * Rehype plugin that highlights search matches across rendered Markdown text and
 * syntax-highlighted code spans without altering copyable plain text or KaTeX math.
 */
export function rehypeSearchHighlight(options?: { plan?: SectionSearchPlan | null }) {
  const plan = options?.plan ?? null;
  return (tree: HastNode) => {
    if (!plan || !plan.compiled.isActive) return;
    walkTree(tree, plan);
  };
}
