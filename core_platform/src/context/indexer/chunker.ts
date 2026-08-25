export interface SourceChunk {
  content: string;
  start_line: number;
  end_line: number;
  kind: 'function' | 'class' | 'block';
}

export type CodeLang = 'gd' | 'py' | 'ts' | 'js';

const CLASS_RE = /(^|\s)(export\s+)?(abstract\s+)?(final\s+)?(class|interface|struct)\s+\w/;
const FUNC_RE =
  /(^|\s)(export\s+)?(default\s+)?(async\s+)?(function\s*\*?\s*\w|def\s+\w)|=>|\bconstructor\s*\(|^\s*(public|private|protected|static)\s+\w+\s*\(/;

export function chunkSource(code: string, lang: CodeLang): SourceChunk[] {
  if (lang === 'gd' || lang === 'py') return indentChunks(code);
  const chunks = braceChunks(code);
  if (chunks.length > 0) return chunks;
  if (code.trim().length === 0) return [];
  return [{ content: code, start_line: 1, end_line: countLines(code), kind: 'block' }];
}

function countLines(text: string): number {
  return text.split(/\r?\n/).length;
}

function classify(header: string): SourceChunk['kind'] {
  if (CLASS_RE.test(header)) return 'class';
  if (FUNC_RE.test(header)) return 'function';
  return 'block';
}

function braceChunks(code: string): SourceChunk[] {
  const lines = code.split(/\r?\n/);
  const chunks: SourceChunk[] = [];
  let depth = 0;
  let openLine = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let inStr: string | null = null;
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      if (inStr) {
        if (ch === '\\') c++;
        else if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        inStr = ch;
        continue;
      }
      if (ch === '{') {
        if (depth === 0) openLine = i;
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0 && openLine >= 0) {
          const slice = lines.slice(openLine, i + 1);
          chunks.push({
            content: slice.join('\n'),
            start_line: openLine + 1,
            end_line: i + 1,
            kind: classify(slice.slice(0, 3).join('\n')),
          });
          openLine = -1;
        }
        if (depth < 0) depth = 0;
      }
    }
  }
  return chunks;
}

const INDENT_DEF_RE = /^\s*(async\s+)?(func|def)\s+\w+/;
const INDENT_CLASS_RE = /^\s*(class|interface)\s+\w/;

function indentChunks(code: string): SourceChunk[] {
  const lines = code.split(/\r?\n/);
  const chunks: SourceChunk[] = [];
  type Open = { indent: number; start: number; kind: SourceChunk['kind'] };
  let open: Open | null = null;
  let lastNonBlank = -1;

  const close = (endExclusive: number): void => {
    if (!open) return;
    const end = Math.max(lastNonBlank, open.start);
    const slice = lines.slice(open.start, end + 1);
    chunks.push({
      content: slice.join('\n'),
      start_line: open.start + 1,
      end_line: end + 1,
      kind: open.kind,
    });
    open = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().length === 0) continue;
    lastNonBlank = i;
    const indent = leadingIndent(line);
    const isClass = INDENT_CLASS_RE.test(line);
    const isDef = INDENT_DEF_RE.test(line);
    if ((isClass || isDef) && (!open || indent <= open.indent)) {
      close(i);
      open = { indent, start: i, kind: isClass ? 'class' : 'function' };
    }
  }
  close(lines.length);
  return chunks;
}

function leadingIndent(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 4;
    else break;
  }
  return n;
}

export interface ChunkTextOptions {
  maxTokens?: number;
  overlap?: number;
}

export function chunkText(
  text: string,
  options: ChunkTextOptions = {}
): SourceChunk[] {
  const maxTokens = Math.max(1, options.maxTokens ?? 500);
  const overlap = Math.min(Math.max(0, options.overlap ?? 50), maxTokens - 1);
  const step = maxTokens - overlap;

  const tokens: string[] = [];
  const offsets: number[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    tokens.push(m[0]);
    offsets.push(m.index);
  }
  if (tokens.length === 0) return [];

  const newlinePositions: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') newlinePositions.push(i);
  }
  const lineAt = (offset: number): number => {
    let lo = 0;
    let hi = newlinePositions.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (newlinePositions[mid] < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo + 1;
  };

  const chunks: SourceChunk[] = [];
  for (let s = 0; s < tokens.length; s += step) {
    const e = Math.min(s + maxTokens, tokens.length);
    const startOffset = offsets[s];
    const endOffset = offsets[e - 1] + tokens[e - 1].length - 1;
    chunks.push({
      content: tokens.slice(s, e).join(' '),
      start_line: lineAt(startOffset),
      end_line: lineAt(endOffset),
      kind: 'block',
    });
    if (e === tokens.length) break;
  }
  return chunks;
}
