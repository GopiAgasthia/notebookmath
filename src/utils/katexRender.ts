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
      output: 'htmlAndMathml',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'LaTeX syntax error';
    return `<span class="math-fallback" title="${escapeHtml(message)}"><code>${escapeHtml(clean)}</code></span>`;
  }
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
      // If a Given line is pure LaTeX like \int_0^1 x \, dx with no prose spaces, render as math
      if (/\\[a-zA-Z]+/.test(part) && !/[a-zA-Z]{4,}\s+[a-zA-Z]{3,}/.test(part.replace(/\\[a-zA-Z]+/g, ''))) {
        return renderMathHtml(part, false);
      }
      return escapeHtml(part);
    })
    .join('');
}
