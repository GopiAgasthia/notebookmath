import katex from 'katex';
import { convertExpToPower } from './mathFormat';

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderMathHtml(expr: string, displayMode = false): string {
  const clean = convertExpToPower(expr.trim());
  if (!clean) return '';
  try {
    return katex.renderToString(clean, {
      displayMode,
      throwOnError: true,
      strict: false,
      trust: false,
      maxExpand: 1000,
      maxSize: 50,
      output: 'htmlAndMathml',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'LaTeX syntax error';
    return `<span class="math-fallback" title="${escapeHtml(message)}"><code>${escapeHtml(clean)}</code></span>`;
  }
}

/**
 * Splits a segment without explicit $...$ delimiters into plain prose and inline
 * LaTeX runs so English text like "Find f'(x) for f(x) = \ln(\sin x)" keeps its spaces.
 */
function renderUnfencedLatexOrProse(segment: string): string {
  if (!/\\[a-zA-Z]+/.test(segment)) {
    return escapeHtml(segment);
  }

  const withoutCmds = segment.replace(/\\[a-zA-Z]+/g, ' ');
  const proseWords = withoutCmds.match(/\b[a-zA-Z]{2,}\b/g) || [];
  const mathTokens = new Set(['dx', 'dy', 'dt', 'du', 'dz', 'sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'ln', 'log', 'lim', 'exp', 'mod']);
  const englishWords = proseWords.filter((w) => !mathTokens.has(w.toLowerCase()));

  // Pure math expression (no English prose words)
  if (englishWords.length === 0) {
    return renderMathHtml(segment, false);
  }

  // If trailing text after the last LaTeX expression has English prose (e.g. "20 \frac{m}{s} decelerates..."),
  // render each standalone LaTeX command expression inline and keep surrounding prose escaped.
  const inlineCmdRe =
    /\\(?:frac|dfrac|tfrac|sqrt|binom)\s*\{[^{}]*\}\s*\{[^{}]*\}(?:\^[a-zA-Z0-9]+)?|\\(?:frac|dfrac|tfrac|sqrt|binom)\s*\{[^{}]*\}|\\(?:int|sum|lim)(?:_(?:\{[^{}]*\}|[a-zA-Z0-9]))?(?:\^(?:\{[^{}]*\}|[a-zA-Z0-9]))?\s*[^.]*|\\[a-zA-Z]+(?:\([^()]*\)|\{[^{}]*\})*/g;

  // Check if there is a prose prefix followed by a single trailing LaTeX tail (e.g. "Find f'(x) for f(x) = \ln(\sin x)")
  const firstCmdIdx = segment.search(/\\[a-zA-Z]+/);
  if (firstCmdIdx > 0) {
    const prefix = segment.slice(0, firstCmdIdx);
    const tail = segment.slice(firstCmdIdx);
    const tailWithoutCmds = tail.replace(/\\[a-zA-Z]+/g, ' ');
    const tailEnglish = (tailWithoutCmds.match(/\b[a-zA-Z]{2,}\b/g) || []).filter(
      (w) => !mathTokens.has(w.toLowerCase())
    );
    if (tailEnglish.length === 0) {
      return `${escapeHtml(prefix)}${renderMathHtml(tail, false)}`;
    }
  }

  let out = '';
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = inlineCmdRe.exec(segment)) !== null) {
    if (match.index > lastIdx) {
      out += escapeHtml(segment.slice(lastIdx, match.index));
    }
    out += renderMathHtml(match[0], false);
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < segment.length) {
    out += escapeHtml(segment.slice(lastIdx));
  }
  return out;
}

/**
 * Renders mixed prose + inline $...$ / \(...\) math safely into HTML.
 */
export function renderMixedTextHtml(text: string): string {
  if (!text) return '';
  // Normalize \(...\) to $...$ for inline prose rendering
  const normalized = text.replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner}$`);
  const parts = normalized.split(/(\$[^$]+\$)/g);
  return parts
    .map((part) => {
      if (part.startsWith('$') && part.endsWith('$') && part.length >= 2) {
        return renderMathHtml(part.slice(1, -1), false);
      }
      return renderUnfencedLatexOrProse(part);
    })
    .join('');
}
