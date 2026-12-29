import { describe, expect, it } from 'vitest';
import { normalizeDelimitersInText, parseDocumentInput, parseStepLine } from '../src/parser/parser';
import { lintDocument } from '../src/linter/linter';
import {
  decodeDocumentFromHash,
  encodeDocumentToHash,
  exportToJson,
  exportToLatex,
  exportToMarkdown,
} from '../src/exporter/exporters';
import { convertExpToPower } from '../src/utils/mathFormat';
import { renderMathHtml } from '../src/utils/katexRender';

describe('Delimiter Normalizer', () => {
  it('converts \\[...\\] and \\(...\\) cleanly with no warnings when balanced', () => {
    const res = normalizeDelimitersInText('Given \\(a = 2\\), evaluate \\[\\int_0^1 x \\, dx\\].');
    expect(res.diagnostics).toHaveLength(0);
    expect(res.normalized).toContain('$a = 2$');
    expect(res.normalized).toContain('$$\\int_0^1 x \\, dx$$');
  });

  it('flags unmatched inline and display delimiters', () => {
    const res = normalizeDelimitersInText('Problem: $x + 1 and \\[ y = 2');
    expect(res.diagnostics.length).toBeGreaterThanOrEqual(2);
    expect(res.diagnostics.some((d) => d.message.includes('\\['))).toBe(true);
    expect(res.diagnostics.some((d) => d.message.includes('$'))).toBe(true);
  });
});

describe('Parser — Messy LLM Fixtures', () => {
  it('parses structured NotebookMath text with aligned steps and notes', () => {
    const input = `Title: Definite Integral Example
Problem: \\int_0^1 x^2 \\, dx
Given:
- Lower limit: 0
- Upper limit: 1
Formula: \\int x^n \\, dx = \\frac{x^{n+1}}{n+1} + C
Steps:
I = \\left[\\frac{x^3}{3}\\right]_0^1 // Apply power rule
= \\frac{1^3}{3} - \\frac{0^3}{3} // Substitute bounds
Answer: \\frac{1}{3}`;

    const parsed = parseDocumentInput(input, 'board');
    expect(parsed.sourceFormat).toBe('structured-text');
    expect(parsed.document.title).toBe('Definite Integral Example');
    expect(parsed.document.given).toHaveLength(2);
    expect(parsed.document.formulas).toHaveLength(1);
    expect(parsed.document.steps).toHaveLength(2);
    expect(parsed.document.steps[0].align).toBe('=');
    expect(parsed.document.steps[0].lhs).toBe('I');
    expect(parsed.document.steps[0].note).toBe('Apply power rule');
    expect(parsed.document.answer).toBe('\\frac{1}{3}');
  });

  it('parses JSON NotebookDocument directly', () => {
    const json = JSON.stringify({
      id: 'prob-001',
      preset: 'lecture',
      title: 'Test Sheet',
      problem: '2x + 4 = 10',
      given: [],
      formulas: [],
      steps: [{ align: '=', lhs: 'x', rhs: '3', note: 'Subtract 4, divide by 2' }],
      answer: '3',
      units: null,
      warnings: [],
    });
    const parsed = parseDocumentInput(json, 'board');
    expect(parsed.sourceFormat).toBe('json');
    expect(parsed.document.preset).toBe('lecture');
    expect(parsed.document.answer).toBe('3');
  });

  it('splits align* steps with & markers cleanly', () => {
    const step = parseStepLine('f(x) &= x^2 + 1 \\\\');
    expect(step.lhs).toBe('f(x)');
    expect(step.align).toBe('=');
    expect(step.rhs).toBe('x^2 + 1');
  });

  it('does not split equality inside subscript limits', () => {
    const step = parseStepLine('S = \\sum_{i=1}^{n} i');
    expect(step.lhs).toBe('S');
    expect(step.align).toBe('=');
    expect(step.rhs).toBe('\\sum_{i=1}^{n} i');
  });
});

describe('Notation Linter & One-Click Fixes', () => {
  it('flags missing differential on integral and fixes it', () => {
    const parsed = parseDocumentInput('Problem: \\int_0^1 x^2\nAnswer: \\frac{1}{3}', 'lecture');
    const warnings = lintDocument(parsed.document);
    const missingDx = warnings.find((w) => w.rule === 'missing-differential');
    expect(missingDx).toBeDefined();
    expect(missingDx?.fix).toBeDefined();
    const fixed = missingDx!.fix!.apply(parsed.document);
    expect(fixed.problem).toContain('dx');
    expect(lintDocument(fixed).some((w) => w.rule === 'missing-differential')).toBe(false);
  });

  it('flags bare summation without limits and adds _{i=1}^{n}', () => {
    const parsed = parseDocumentInput('Problem: \\sum i^2\nAnswer: \\frac{n(n+1)(2n+1)}{6}', 'lecture');
    const bareSum = lintDocument(parsed.document).find((w) => w.rule === 'missing-bounds');
    expect(bareSum).toBeDefined();
    const fixed = bareSum!.fix!.apply(parsed.document);
    expect(fixed.problem).toContain('\\sum_{i=1}^{n}');
  });

  it('flags ambiguous inline slash and converts to \\frac', () => {
    const parsed = parseDocumentInput('Problem: 1/2x + 3/4\nAnswer: 1/2x + 3/4', 'scratchpad');
    const slashWarn = lintDocument(parsed.document).find((w) => w.rule === 'ambiguous-slash');
    expect(slashWarn).toBeDefined();
    const fixed = slashWarn!.fix!.apply(parsed.document);
    expect(fixed.problem).toContain('\\frac{1}{2x}');
  });

  it('flags unbalanced braces and repairs missing closing brace', () => {
    const parsed = parseDocumentInput('Problem: \\frac{x+1{2}\nAnswer: 1', 'scratchpad');
    const braceWarn = lintDocument(parsed.document).find((w) => w.rule === 'delimiter-mismatch');
    expect(braceWarn).toBeDefined();
    expect(braceWarn?.severity).toBe('error');
    const fixed = braceWarn!.fix!.apply(parsed.document);
    expect(lintDocument(fixed).some((w) => w.rule === 'delimiter-mismatch')).toBe(false);
  });

  it('flags bare trig/log functions and escapes them', () => {
    const parsed = parseDocumentInput('Problem: ln(sin x)\nAnswer: cot x', 'lecture');
    const fnWarn = lintDocument(parsed.document).find((w) => w.rule === 'bare-function-name');
    expect(fnWarn).toBeDefined();
    const fixed = fnWarn!.fix!.apply(parsed.document);
    expect(fixed.problem).toContain('\\ln');
    expect(fixed.problem).toContain('\\sin');
    expect(fixed.answer).toContain('\\cot');
  });

  it('recommends Given/Formula on Board Exam preset and flags missing units on physics problems', () => {
    const parsed = parseDocumentInput(
      'Title: Braking Car\nProblem: A car moving at 20 m/s stops with acceleration -4 m/s^2. Find distance.',
      'board'
    );
    const rules = lintDocument(parsed.document).map((w) => w.rule);
    expect(rules).toContain('missing-given');
    expect(rules).toContain('missing-formula');
    expect(rules).toContain('missing-units');
    expect(rules).toContain('unboxed-answer');
  });
});

describe('Exporters & Roundtrip', () => {
  const sample = parseDocumentInput(
    `Title: Quadratic Check
Problem: x^2 = 9
Given:
- $x > 0$
Formula: x = \\pm \\sqrt{a}
Steps:
x = \\sqrt{9} // Take positive root
= 3 // Simplify
Answer: 3`,
    'board'
  ).document;

  it('exports clean LaTeX with align* and boxed final answer', () => {
    const tex = exportToLatex(sample, true);
    expect(tex).toContain('\\documentclass[11pt]{article}');
    expect(tex).toContain('\\begin{align*}');
    expect(tex).toContain('\\boxed{3}');
    expect(tex).toContain('does not verify mathematical correctness');
  });

  it('exports clean Markdown compatible with Obsidian/GitHub', () => {
    const md = exportToMarkdown(sample);
    expect(md).toContain('# Quadratic Check');
    expect(md).toContain('\\begin{aligned}');
    expect(md).toContain('$$\\boxed{3}$$');
  });

  it('roundtrips JSON export and URL-hash encoding cleanly', () => {
    const json = exportToJson(sample);
    expect(JSON.parse(json).title).toBe('Quadratic Check');
    const hash = encodeDocumentToHash(sample);
    const decoded = decodeDocumentFromHash(hash);
    expect(decoded).not.toBeNull();
    expect(decoded?.title).toBe(sample.title);
    expect(decoded?.answer).toBe(sample.answer);
    expect(decoded?.steps).toHaveLength(sample.steps.length);
  });

  it('fixes x^3/3 and 1/4x^2 accurately without corrupting exponents', () => {
    const parsed = parseDocumentInput('Steps:\n[x^3/3 + 1/4x^2]_0^1', 'scratchpad');
    const slashWarn = lintDocument(parsed.document).find((w) => w.rule === 'ambiguous-slash');
    expect(slashWarn).toBeDefined();
    const fixed = slashWarn!.fix!.apply(parsed.document);
    expect(fixed.steps[0].rhs).toBe('[\\frac{x^3}{3} + \\frac{1}{4x^2}]_0^1');
  });

  it('skips conversational LLM filler preamble before Problem:', () => {
    const raw = `Sure! Let's solve this step by step:
Problem: Evaluate \\int_0^1 x^2 \\, dx
Answer: \\frac{1}{3}`;
    const parsed = parseDocumentInput(raw, 'board');
    expect(parsed.document.problem).not.toContain('Sure!');
    expect(parsed.document.problem).toContain('\\int_0^1');
  });

  it('keeps mixed prose + inline $...$ problems outside display math delimiters on export', () => {
    const phys = parseDocumentInput(
      'Title: Speed\nProblem: A car moving at $20\\text{ m/s}$ stops in $5\\text{ s}$. Find acceleration.\nAnswer: -4',
      'board'
    ).document;
    const tex = exportToLatex(phys, false);
    const md = exportToMarkdown(phys);
    expect(tex).not.toContain('\\[\nA car moving');
    expect(md).not.toContain('$$\nA car moving');
  });
});

describe('Exponential superscript conversion', () => {
  it('converts \\exp\\left(...\\right), \\exp(...), and bare exp(...) to e^{...}', () => {
    expect(convertExpToPower('\\frac{1}{2b} \\exp\\left(-\\frac{|x - \\mu|}{b}\\right)')).toBe(
      '\\frac{1}{2b} e^{-\\frac{|x - \\mu|}{b}}'
    );
    expect(convertExpToPower('\\exp(-\\frac{5}{13})')).toBe('e^{-\\frac{5}{13}}');
    expect(convertExpToPower('exp((x-1)^2) + \\exp\\!(-x)')).toBe('e^{(x-1)^2} + e^{-x}');
    expect(convertExpToPower('\\exp(\\exp(x))')).toBe('e^{e^{x}}');
  });

  it('preserves unrelated words, superscripted \\exp^2, and unbalanced delimiters', () => {
    expect(convertExpToPower('expected(x)')).toBe('expected(x)');
    expect(convertExpToPower('\\exp^2(x)')).toBe('\\exp^2(x)');
    expect(convertExpToPower('\\exp(x + 1')).toBe('\\exp(x + 1');
    expect(convertExpToPower('\\text{exp}(x)')).toBe('\\text{exp}(x)');
  });

  it('renders \\exp(...) as superscript e in KaTeX output', () => {
    const html = renderMathHtml('\\frac{5}{26} \\exp\\left(-\\frac{5}{13}\\right)');
    expect(html).not.toContain('>exp<');
    expect(html).toContain('<msup>');
  });

  it('flags \\exp(...) in the linter and fixes it cleanly without triggering bare-function-name', () => {
    const parsed = parseDocumentInput(
      'Problem: f(x) = exp(-x)\nAnswer: \\frac{5}{26} \\exp\\left(-\\frac{5}{13}\\right)',
      'lecture'
    );
    const warnings = lintDocument(parsed.document);
    expect(warnings.some((w) => w.rule === 'bare-function-name')).toBe(false);
    const expWarn = warnings.find((w) => w.rule === 'prefer-exp-power');
    expect(expWarn).toBeDefined();
    const fixed = expWarn!.fix!.apply(parsed.document);
    expect(fixed.problem).toBe('f(x) = e^{-x}');
    expect(fixed.answer).toBe('\\frac{5}{26} e^{-\\frac{5}{13}}');
    expect(lintDocument(fixed).some((w) => w.rule === 'prefer-exp-power')).toBe(false);
  });
});

