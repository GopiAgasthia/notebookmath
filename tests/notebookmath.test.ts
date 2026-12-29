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
import { renderMathHtml, renderMixedTextHtml } from '../src/utils/katexRender';
import { renderProblemSmart, renderSheetHtml } from '../src/components/sheetRenderer';
import { MESSY_LLM_SAMPLES } from '../src/utils/prompts';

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

describe('Fraction, Function & Rendering Regressions', () => {
  const applySafeFixes = (raw: string, preset: 'board' | 'lecture' | 'scratchpad' = 'scratchpad') => {
    let doc = parseDocumentInput(raw, preset).document;
    for (let pass = 0; pass < 25; pass++) {
      const fixable = lintDocument(doc).find(
        (w) =>
          w.fix &&
          w.rule !== 'missing-given' &&
          w.rule !== 'missing-formula' &&
          w.rule !== 'unboxed-answer'
      );
      if (!fixable?.fix) break;
      doc = fixable.fix.apply(doc);
    }
    return doc;
  };

  it('fixes Trig & Log Messy Output without slicing d/dx, du/dx, sin, or cos', () => {
    const sample = MESSY_LLM_SAMPLES.find((s) => s.label === 'Trig & Log Messy Output');
    expect(sample).toBeDefined();
    const fixed = applySafeFixes(sample!.raw, 'scratchpad');

    expect(fixed.problem).toBe("Find f'(x) for f(x) = \\ln(\\sin x)");
    expect(fixed.formulas[0]).toBe('\\frac{d}{dx} \\ln(u) = \\frac{1}{u} * \\frac{du}{dx}');
    expect(fixed.steps[0].rhs).toBe('\\frac{1}{\\sin x} * \\cos x');
    expect(fixed.steps[1].rhs).toBe('\\frac{\\cos x}{\\sin x}');
    expect(fixed.steps[2].rhs).toBe('\\cot x');
    expect(fixed.answer).toBe('\\cot x');

    const remaining = lintDocument(fixed).map((w) => w.rule);
    expect(remaining).not.toContain('ambiguous-slash');
    expect(remaining).not.toContain('bare-function-name');
  });

  it('converts differentials and trig ratios cleanly even when bare-function-name runs first or alone', () => {
    const parsed = parseDocumentInput(
      'Formula: dy/dt + d^2y/dx^2\nSteps:\n1/sin x * cos x\ncos x / sin x\n(x+1)/(x-1)\n1/\\sin x',
      'lecture'
    );
    const warnings = lintDocument(parsed.document);
    // bare-function-name should precede ambiguous-slash
    const fnIdx = warnings.findIndex((w) => w.rule === 'bare-function-name');
    const slashIdx = warnings.findIndex((w) => w.rule === 'ambiguous-slash');
    expect(fnIdx).toBeGreaterThanOrEqual(0);
    expect(slashIdx).toBeGreaterThan(fnIdx);

    const fixed = applySafeFixes(
      'Formula: dy/dt + d^2y/dx^2\nSteps:\n1/sin x * cos x\ncos x / sin x\n(x+1)/(x-1)\n1/\\sin x',
      'lecture'
    );
    expect(fixed.formulas[0]).toBe('\\frac{dy}{dt} + \\frac{d^2y}{dx^2}');
    expect(fixed.steps[0].rhs).toBe('\\frac{1}{\\sin x} * \\cos x');
    expect(fixed.steps[1].rhs).toBe('\\frac{\\cos x}{\\sin x}');
    expect(fixed.steps[2].rhs).toBe('\\frac{x+1}{x-1}');
    expect(fixed.steps[3].rhs).toBe('\\frac{1}{\\sin x}');
  });

  it('escapes bare trig name before \\frac while leaving \\text{...} untouched', () => {
    const parsed = parseDocumentInput('Problem: cos \\frac{x}{\\sin x} + \\text{sin wave}', 'lecture');
    const fnWarn = lintDocument(parsed.document).find((w) => w.rule === 'bare-function-name');
    expect(fnWarn).toBeDefined();
    const fixed = fnWarn!.fix!.apply(parsed.document);
    expect(fixed.problem).toBe('\\cos \\frac{x}{\\sin x} + \\text{sin wave}');
  });

  it('does not rewrite physics prose units like m/s or m/s^2 into \\frac', () => {
    const sample = MESSY_LLM_SAMPLES.find((s) => s.label === 'Unformatted Kinematics (Physics)');
    expect(sample).toBeDefined();
    const fixed = applySafeFixes(sample!.raw, 'scratchpad');
    expect(fixed.problem).toContain('20 m/s');
    expect(fixed.problem).toContain('4 m/s^2');
    expect(fixed.problem).not.toContain('\\frac{m}{s}');
  });

  it('still flags and fixes math fractions in a field that also contains \\text{m/s}', () => {
    const parsed = parseDocumentInput('Problem: v = 1/2x \\text{ m/s}', 'scratchpad');
    const slashWarn = lintDocument(parsed.document).find((w) => w.rule === 'ambiguous-slash');
    expect(slashWarn).toBeDefined();
    const fixed = slashWarn!.fix!.apply(parsed.document);
    expect(fixed.problem).toBe('v = \\frac{1}{2x} \\text{ m/s}');
  });

  it('keeps prose spaces in mixed problems like "Find f\'(x) for f(x) = \\ln(\\sin x)"', () => {
    const html = renderProblemSmart("Find f'(x) for f(x) = \\ln(\\sin x)", true);
    expect(html).toContain('Find f&#39;(x) for f(x) = ');
    expect(html).toContain('class="katex"');
  });

  it('does not swallow trailing English prose into KaTeX math mode', () => {
    const html = renderProblemSmart(
      'A car moving at 20 \\frac{m}{s} decelerates uniformly at 4 \\frac{m}{s^2} until it stops.',
      true
    );
    expect(html).toContain('decelerates uniformly at');
    expect(html).not.toContain('deceleratesuniformlyat');
  });

  it('keeps inline prose separate from LaTeX in renderMixedTextHtml', () => {
    const html = renderMixedTextHtml("Find f'(x) for f(x) = \\ln(\\sin x)");
    expect(html).toContain('Find f&#39;(x) for f(x) = ');
    expect(html).toContain('class="katex"');
  });
});

describe('Security Hardening', () => {
  const toBase64Url = (obj: unknown): string => {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };

  it('sanitizes untrusted preset and malformed fields in URL hash decoding', () => {
    const malicious = {
      id: 'evil',
      preset: '" onclick="alert(1)',
      title: 'Test',
      problem: 'x=1',
      given: ['ok', 123, null],
      formulas: ['a=b', { bad: true }],
      steps: [{ lhs: 'x', align: '=', rhs: '1', note: 'n' }, null, { rhs: 42 }],
      answer: '1',
      units: { bad: true },
      warnings: [{ bad: true }],
    };
    const decoded = decodeDocumentFromHash(`#sheet=${toBase64Url(malicious)}`);
    expect(decoded).not.toBeNull();
    expect(decoded!.preset).toBe('board');
    expect(decoded!.given).toEqual(['ok']);
    expect(decoded!.formulas).toEqual(['a=b']);
    expect(decoded!.steps).toHaveLength(2);
    expect(decoded!.steps[1].rhs).toBe('42');
    expect(decoded!.units).toBeNull();
    expect(decoded!.warnings).toEqual([]);
  });

  it('rejects oversized URL hash payloads', () => {
    const oversized = { title: 'Big', problem: 'x'.repeat(140_000), steps: [] };
    expect(decodeDocumentFromHash(`#sheet=${toBase64Url(oversized)}`)).toBeNull();
  });

  it('never interpolates raw crafted preset into HTML attributes', () => {
    const html = renderSheetHtml(
      {
        id: 'x',
        preset: '" onclick="alert(1)' as unknown as 'board',
        title: 'Safe',
        problem: 'x = 1',
        given: [],
        formulas: [],
        steps: [],
        answer: '1',
        units: null,
        warnings: [],
      },
      { hideAnswer: false, hideSteps: false, paperSize: 'A4' }
    );
    expect(html).not.toContain('onclick="alert(1)"');
    expect(html).toContain('data-preset="board"');
  });

  it('escapes dangerous LaTeX characters in title, note, and units on export', () => {
    const parsed = parseDocumentInput(
      `Title: Evil \\write18{id} $x$ ^ ~ % & # _
Problem: x = 1
Steps:
x = 1 // \\input{/etc/passwd}
Answer: 1
Units: m\\text{x}`,
      'board'
    ).document;
    const tex = exportToLatex(parsed, false);
    expect(tex).not.toContain('\\write18{id}');
    expect(tex).not.toContain('\\input{/etc/passwd}');
    expect(tex).toContain('\\textbackslash{}write18\\{id\\}');
    expect(tex).toContain('\\textbackslash{}input\\{/etc/passwd\\}');
    expect(tex).toContain('\\$x\\$');
  });

  it('caps KaTeX macro expansion to prevent DoS', () => {
    const bomb = '\\def\\a{\\a\\a}\\a';
    const html = renderMathHtml(bomb);
    expect(html).toContain('math-fallback');
  });
});


