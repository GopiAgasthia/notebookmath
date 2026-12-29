import type { AlignmentOperator, NotebookDocument } from '../types';
import { sanitizeDocument } from '../parser/parser';

function alignToLatex(op: AlignmentOperator): string {
  switch (op) {
    case '=':
      return '=';
    case '≈':
      return '\\approx';
    case '≤':
      return '\\le';
    case '≥':
      return '\\ge';
    case '<':
      return '<';
    case '>':
      return '>';
    case '→':
      return '\\to';
    case '⇒':
      return '\\implies';
    case '⟺':
      return '\\iff';
    default:
      return '';
  }
}

function isMixedProseMath(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.includes('$') || trimmed.includes('\\(')) return true;
  const withoutCmds = trimmed.replace(/\\[a-zA-Z]+/g, ' ');
  const proseWords = withoutCmds.match(/\b[a-zA-Z]{3,}\b/g) || [];
  return proseWords.length >= 3;
}

export function exportToLatex(doc: NotebookDocument, standalone = false): string {
  const lines: string[] = [];

  if (standalone) {
    lines.push('\\documentclass[11pt]{article}');
    lines.push('\\usepackage{amsmath, amssymb, geometry}');
    lines.push('\\geometry{a4paper, margin=1in}');
    lines.push('\\begin{document}');
    lines.push('');
  }

  lines.push(`\\section*{${escapeLatexText(doc.title || 'Math Sheet')}}`);
  lines.push('');

  if (doc.problem.trim()) {
    lines.push('\\textbf{Problem.}');
    if (isMixedProseMath(doc.problem)) {
      lines.push(doc.problem.trim());
    } else {
      lines.push(`\\[\n${doc.problem.trim()}\n\\]`);
    }
    lines.push('');
  }

  if (doc.given.length > 0) {
    lines.push('\\textbf{Given.}');
    lines.push('\\begin{itemize}');
    for (const g of doc.given) {
      lines.push(`  \\item ${g}`);
    }
    lines.push('\\end{itemize}');
    lines.push('');
  }

  if (doc.domain) {
    lines.push(`\\textbf{Domain:} $${doc.domain}$`);
    lines.push('');
  }

  if (doc.formulas.length > 0) {
    lines.push('\\textbf{Formula.}');
    for (const f of doc.formulas) {
      lines.push(`\\[\n${f.trim()}\n\\]`);
    }
    lines.push('');
  }

  if (doc.steps.length > 0) {
    lines.push('\\textbf{Derivation.}');
    lines.push('\\begin{align*}');
    doc.steps.forEach((step, idx) => {
      const op = alignToLatex(step.align);
      const note = step.note ? ` && \\text{(${escapeLatexText(step.note)})}` : '';
      const end = idx < doc.steps.length - 1 ? ' \\\\' : '';
      if (op) {
        lines.push(`  ${step.lhs.trim()} &${op} ${step.rhs.trim()}${note}${end}`);
      } else {
        lines.push(`  & ${step.rhs.trim()}${note}${end}`);
      }
    });
    lines.push('\\end{align*}');
    lines.push('');
  }

  if (doc.answer.trim()) {
    const unitSuffix = doc.units ? `\\;\\text{${escapeLatexText(doc.units)}}` : '';
    lines.push('\\textbf{Final Answer.}');
    lines.push(`\\[\n\\boxed{${doc.answer.trim()}${unitSuffix}}\n\\]`);
  }

  lines.push('');
  lines.push('% Note: Formatted by NotebookMath. Style linting does not verify mathematical correctness.');

  if (standalone) {
    lines.push('\\end{document}');
  }

  return lines.join('\n');
}

export function exportToMarkdown(doc: NotebookDocument): string {
  const lines: string[] = [];
  lines.push(`# ${doc.title || 'Math Sheet'}`);
  lines.push('');

  if (doc.problem.trim()) {
    lines.push('## Problem');
    lines.push('');
    if (isMixedProseMath(doc.problem)) {
      lines.push(doc.problem.trim());
    } else {
      lines.push('$$');
      lines.push(doc.problem.trim());
      lines.push('$$');
    }
    lines.push('');
  }

  if (doc.given.length > 0) {
    lines.push('## Given');
    lines.push('');
    for (const g of doc.given) {
      lines.push(`- ${g}`);
    }
    lines.push('');
  }

  if (doc.domain) {
    lines.push(`**Domain:** $${doc.domain}$`);
    lines.push('');
  }

  if (doc.formulas.length > 0) {
    lines.push('## Formula');
    lines.push('');
    for (const f of doc.formulas) {
      lines.push('$$');
      lines.push(f.trim());
      lines.push('$$');
    }
    lines.push('');
  }

  if (doc.steps.length > 0) {
    lines.push('## Steps');
    lines.push('');
    lines.push('$$');
    lines.push('\\begin{aligned}');
    doc.steps.forEach((step, idx) => {
      const op = alignToLatex(step.align);
      const note = step.note ? ` && \\text{(${escapeLatexText(step.note)})}` : '';
      const end = idx < doc.steps.length - 1 ? ' \\\\' : '';
      if (op) {
        lines.push(`${step.lhs.trim()} &${op} ${step.rhs.trim()}${note}${end}`);
      } else {
        lines.push(`& ${step.rhs.trim()}${note}${end}`);
      }
    });
    lines.push('\\end{aligned}');
    lines.push('$$');
    lines.push('');
  }

  if (doc.answer.trim()) {
    const unitSuffix = doc.units ? `\\;\\text{${escapeLatexText(doc.units)}}` : '';
    lines.push('## Answer');
    lines.push('');
    lines.push(`$$\\boxed{${doc.answer.trim()}${unitSuffix}}$$`);
    lines.push('');
  }

  lines.push('> *Formatted with NotebookMath — style linting does not guarantee mathematical correctness.*');
  return lines.join('\n');
}

export function exportToJson(doc: NotebookDocument): string {
  const clean: NotebookDocument = {
    id: doc.id,
    preset: doc.preset,
    title: doc.title,
    ...(doc.subject ? { subject: doc.subject } : {}),
    ...(doc.difficulty ? { difficulty: doc.difficulty } : {}),
    problem: doc.problem,
    given: doc.given,
    formulas: doc.formulas,
    steps: doc.steps,
    answer: doc.answer,
    units: doc.units,
    ...(doc.domain ? { domain: doc.domain } : {}),
    warnings: doc.warnings,
  };
  return JSON.stringify(clean, null, 2);
}

export function encodeDocumentToHash(doc: NotebookDocument): string {
  const json = exportToJson(doc);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `#sheet=${b64}`;
}

const MAX_HASH_LENGTH = 131_072;

export function decodeDocumentFromHash(hash: string): NotebookDocument | null {
  if (!hash || !hash.startsWith('#sheet=') || hash.length > MAX_HASH_LENGTH) return null;
  try {
    const b64url = hash.slice('#sheet='.length);
    const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as unknown;
    return sanitizeDocument(parsed, 'board');
  } catch {
    return null;
  }
}

const LATEX_ESCAPE_MAP: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '$': '\\$',
  '%': '\\%',
  '&': '\\&',
  '#': '\\#',
  '_': '\\_',
  '^': '\\textasciicircum{}',
  '~': '\\textasciitilde{}',
};

function escapeLatexText(text: string): string {
  return text.replace(/[\\{}$%&#_^~]/g, (ch) => LATEX_ESCAPE_MAP[ch] ?? ch);
}
