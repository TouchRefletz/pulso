export interface MarkdownLineBlock {
  kind: 'heading' | 'quote' | 'check' | 'bullet' | 'paragraph';
  lineIndex: number;
  checked?: boolean;
  segments: Array<{ text: string; bold?: boolean; code?: boolean; href?: string }>;
}

const CHECKLIST_LINE_RE = /^(\s*(?:[-*]\s+)?)\[(\s*|[xX])\](\s*)(.*)$/;

function parseInlineSegments(
  line: string
): Array<{ text: string; bold?: boolean; code?: boolean; href?: string }> {
  const tokens: Array<{ text: string; bold?: boolean; code?: boolean; href?: string }> = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ text: line.slice(lastIdx, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ text: raw.slice(2, -2), bold: true });
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ text: raw.slice(1, -1), code: true });
    } else {
      const linkMatch = raw.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (linkMatch) {
        tokens.push({ text: linkMatch[1], href: linkMatch[2] });
      } else {
        tokens.push({ text: raw });
      }
    }
    lastIdx = match.index + raw.length;
  }

  if (lastIdx < line.length) {
    tokens.push({ text: line.slice(lastIdx) });
  }
  return tokens;
}

export function parseMarkdownLite(text: string): MarkdownLineBlock[] {
  return text.split(/\r?\n/).map((rawLine, lineIndex) => {
    const line = rawLine.trimEnd();
    const checkMatch = line.match(CHECKLIST_LINE_RE);
    if (checkMatch) {
      const checked = checkMatch[2].trim().toLowerCase() === 'x';
      return {
        kind: 'check',
        lineIndex,
        checked,
        segments: parseInlineSegments(checkMatch[4] ?? ''),
      };
    }
    if (line.startsWith('### ') || line.startsWith('## ') || line.startsWith('# ')) {
      const stripped = line.replace(/^#{1,3}\s+/, '');
      return { kind: 'heading', lineIndex, segments: parseInlineSegments(stripped) };
    }
    if (line.startsWith('> ')) {
      return { kind: 'quote', lineIndex, segments: parseInlineSegments(line.slice(2)) };
    }
    if (/^\s*[-*]\s+/.test(line)) {
      return {
        kind: 'bullet',
        lineIndex,
        segments: parseInlineSegments(line.replace(/^\s*[-*]\s+/, '')),
      };
    }
    return { kind: 'paragraph', lineIndex, segments: parseInlineSegments(line) };
  });
}

export function toggleMarkdownCheckLine(text: string, lineIndex: number): string {
  const lines = text.split(/\r?\n/);
  const target = lines[lineIndex];
  if (target === undefined) return text;
  const m = target.match(CHECKLIST_LINE_RE);
  if (!m) return text;
  const isChecked = m[2].trim().toLowerCase() === 'x';
  const nextBox = isChecked ? '[ ]' : '[x]';
  const gap = m[3] || ' ';
  lines[lineIndex] = `${m[1]}${nextBox}${gap}${m[4]}`;
  return lines.join('\n');
}
