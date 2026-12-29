import type { LintWarning, NotebookDocument, StepItem } from '../types';
import { convertExpToPower } from '../utils/mathFormat';

function countBraces(expr: string): { open: number; close: number } {
  let open = 0;
  let close = 0;
  for (let i = 0; i < expr.length; i++) {
    if (expr[i] === '\\') {
      i++; // skip escaped brace \{ or \}
      continue;
    }
    if (expr[i] === '{') open++;
    else if (expr[i] === '}') close++;
  }
  return { open, close };
}

function replaceBareMathFunctions(expr: string): string {
  // Replace bare sin/cos/tan/sec/csc/cot/ln/log/lim not preceded by backslash or letter
  return expr.replace(/(?<![\\a-zA-Z])(sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|ln|log|lim)(?=\s*[\(\^_a-zA-Z0-9])/g, '\\$1');
}

function findAmbiguousSlash(expr: string): RegExpMatchArray | null {
  // Ignore URLs, comments, and \frac
  if (/https?:\/\//.test(expr)) return null;
  // Detect patterns like 1/2x, x^3/3, 1/4x^2, (x+1)/(x-1), 3/4t
  return expr.match(
    /(?<![\\\w^])(\([^)]+\)|[0-9]*[a-zA-Z](?:_(?:\{[^}]+\}|\w))?(?:\^(?:\{[^}]+\}|\w))?|[0-9]+)\s*\/\s*(\([^)]+\)|[0-9]*[a-zA-Z](?:_(?:\{[^}]+\}|\w))?(?:\^(?:\{[^}]+\}|\w))?|[0-9]+)/
  );
}

function suggestFracFix(expr: string): string {
  // Skip rewriting inside \text{...} (e.g., m/s)
  return expr.replace(
    /(\\text\{[^}]*\})|(?<![\\\w^])(\([^)]+\)|[0-9]*[a-zA-Z](?:_(?:\{[^}]+\}|\w))?(?:\^(?:\{[^}]+\}|\w))?|[0-9]+)\s*\/\s*(\([^)]+\)|[0-9]*[a-zA-Z](?:_(?:\{[^}]+\}|\w))?(?:\^(?:\{[^}]+\}|\w))?|[0-9]+)/g,
    (full, textBlock: string | undefined, num: string | undefined, den: string | undefined) => {
      if (textBlock) return textBlock;
      if (!num || !den) return full;
      const cleanNum = num.replace(/^\((.+)\)$/, '$1');
      const cleanDen = den.replace(/^\((.+)\)$/, '$1');
      return `\\frac{${cleanNum}}{${cleanDen}}`;
    }
  );
}

function hasMissingDifferential(expr: string): boolean {
  // Strip inner \left...\right cleanly and search for \int without matching d[a-z] or d\theta
  if (!/\\int(?![a-zA-Z])/.test(expr)) return false;
  const hasDiff = /(?:\b|[\s\\,])d(?:\\,|\\!|\\:|\\;|\s)*(?:[a-zA-Z]|\\theta|\\phi|\\alpha|\\beta|\\tau)/.test(expr);
  return !hasDiff;
}

function hasBareSummation(expr: string): boolean {
  // Match \sum not immediately followed (ignoring spaces) by _ or ^
  const regex = /\\sum(?![a-zA-Z])(?!\s*[_^])/g;
  return regex.test(expr);
}

function mapAllExprs(doc: NotebookDocument, fn: (s: string) => string): NotebookDocument {
  return {
    ...doc,
    problem: fn(doc.problem),
    formulas: doc.formulas.map(fn),
    steps: doc.steps.map((st: StepItem) => ({
      ...st,
      lhs: fn(st.lhs),
      rhs: fn(st.rhs),
    })),
    answer: fn(doc.answer),
  };
}

export function lintDocument(doc: NotebookDocument): LintWarning[] {
  const warnings: LintWarning[] = [];
  let idx = 0;
  const nextId = (rule: string) => `${rule}-${++idx}`;

  const fieldsToScan: Array<{ field: string; text: string }> = [
    { field: 'problem', text: doc.problem },
    ...doc.formulas.map((f, i) => ({ field: `formulas[${i}]`, text: f })),
    ...doc.steps.flatMap((s, i) => [
      { field: `steps[${i}].lhs`, text: s.lhs },
      { field: `steps[${i}].rhs`, text: s.rhs },
    ]),
    { field: 'answer', text: doc.answer },
  ];

  // 1. Delimiter / brace mismatches
  for (const item of fieldsToScan) {
    if (!item.text) continue;
    const { open, close } = countBraces(item.text);
    if (open !== close) {
      warnings.push({
        id: nextId('brace-mismatch'),
        rule: 'delimiter-mismatch',
        severity: 'error',
        field: item.field,
        message: `Unbalanced braces in ${item.field}: ${open} "{" vs ${close} "}".`,
        snippet: item.text,
        fix:
          open > close
            ? {
                label: `Append ${open - close} missing "}"`,
                apply: (d) =>
                  patchField(d, item.field, (val) => val + '}'.repeat(open - close)),
              }
            : undefined,
      });
    }
    // Check unclosed \left vs \right
    const lefts = (item.text.match(/\\left(?![a-zA-Z])/g) || []).length;
    const rights = (item.text.match(/\\right(?![a-zA-Z])/g) || []).length;
    if (lefts !== rights) {
      warnings.push({
        id: nextId('leftright-mismatch'),
        rule: 'delimiter-mismatch',
        severity: 'warning',
        field: item.field,
        message: `Unmatched \\left / \\right delimiters in ${item.field} (${lefts} vs ${rights}).`,
        snippet: item.text,
      });
    }
  }

  // 2. Missing differential in integrals (dx, dt, du...)
  for (const item of fieldsToScan) {
    if (!item.text) continue;
    if (hasMissingDifferential(item.text)) {
      warnings.push({
        id: nextId('missing-dx'),
        rule: 'missing-differential',
        severity: 'warning',
        field: item.field,
        message: `Integral in ${item.field} is missing a differential (e.g., dx, dt, or du).`,
        snippet: item.text,
        fix: {
          label: 'Append "\\, dx"',
          apply: (d) => patchField(d, item.field, (val) => `${val.trim()} \\, dx`),
        },
      });
    }
  }

  // 3. Bare summation without lower/upper bounds
  for (const item of fieldsToScan) {
    if (!item.text) continue;
    if (hasBareSummation(item.text)) {
      warnings.push({
        id: nextId('missing-sum-bounds'),
        rule: 'missing-bounds',
        severity: 'warning',
        field: item.field,
        message: `Summation in ${item.field} omits lower/upper limits (e.g., _{i=1}^{n}).`,
        snippet: item.text,
        fix: {
          label: 'Add _{i=1}^{n}',
          apply: (d) =>
            patchField(d, item.field, (val) =>
              val.replace(/\\sum(?![a-zA-Z])(?!\s*[_^])/g, '\\sum_{i=1}^{n}')
            ),
        },
      });
    }
  }

  // 4. Ambiguous inline `/` division
  for (const item of fieldsToScan) {
    if (!item.text) continue;
    // Skip simple unit strings or prose notes
    const m = findAmbiguousSlash(item.text);
    if (m && !/\\text\{[^}]*\//.test(item.text)) {
      warnings.push({
        id: nextId('ambiguous-slash'),
        rule: 'ambiguous-slash',
        severity: 'warning',
        field: item.field,
        message: `Ambiguous inline division "${m[0].trim()}" in ${item.field}. Prefer explicit \\frac{num}{den} notation.`,
        snippet: m[0].trim(),
        fix: {
          label: 'Convert "/" to \\frac{…}{…}',
          apply: (d) => patchField(d, item.field, suggestFracFix),
        },
      });
    }
  }

  // 5. Bare trig/log function names (sin x -> \sin x)
  const bareFnFields = fieldsToScan.filter(
    (item) => item.text && replaceBareMathFunctions(item.text) !== item.text
  );
  if (bareFnFields.length > 0) {
    warnings.push({
      id: nextId('bare-trig-log'),
      rule: 'bare-function-name',
      severity: 'info',
      field: bareFnFields[0].field,
      message: `Found unescaped math function names (e.g., sin, cos, ln, log) in ${bareFnFields.length} field(s). Use \\sin, \\cos, \\ln for upright academic typography.`,
      snippet: bareFnFields[0].text,
      fix: {
        label: 'Escape all math functions',
        apply: (d) => mapAllExprs(d, replaceBareMathFunctions),
      },
    });
  }

  // 6. Unstated domain check (\sqrt, \ln, denominator with variable)
  const combinedMath = fieldsToScan.map((f) => f.text).join(' ');
  const hasDomainSensitive =
    /\\ln(?![a-zA-Z])/.test(combinedMath) ||
    /\\sqrt\{[^}]*[a-zA-Z][^}]*\}/.test(combinedMath) ||
    /\\frac\{[^}]+\}\{[^}]*[a-zA-Z][^}]*\}/.test(combinedMath);
  if (hasDomainSensitive && !doc.domain && !doc.given.some((g) => /≠|\\neq|>|<|domain|≥|\\ge/i.test(g))) {
    const suggestion = /\\ln/.test(combinedMath)
      ? 'x > 0'
      : /\\sqrt/.test(combinedMath)
        ? 'x \\ge 0'
        : 'x \\neq 0';
    warnings.push({
      id: nextId('unstated-domain'),
      rule: 'unstated-domain',
      severity: 'info',
      field: 'domain',
      message: 'Expression involves a variable denominator, logarithm, or radical without an explicit domain constraint.',
      fix: {
        label: `Add domain note (${suggestion})`,
        apply: (d) => ({ ...d, domain: suggestion }),
      },
    });
  }

  // 7. Missing Given / Formula in Board Exam preset
  if (doc.preset === 'board') {
    if (doc.problem.trim() && doc.given.length === 0) {
      warnings.push({
        id: nextId('missing-given'),
        rule: 'missing-given',
        severity: 'info',
        field: 'given',
        message: 'Board Exam preset recommends an explicit "Given" block before substitution.',
        fix: {
          label: 'Insert starter Given item',
          apply: (d) => ({
            ...d,
            given: d.given.length ? d.given : ['State known values and constraints here'],
          }),
        },
      });
    }
    if (doc.problem.trim() && doc.formulas.length === 0) {
      warnings.push({
        id: nextId('missing-formula'),
        rule: 'missing-formula',
        severity: 'info',
        field: 'formulas',
        message: 'Board Exam preset recommends stating the governing formula before substituting numbers.',
        fix: {
          label: 'Insert starter Formula row',
          apply: (d) => ({
            ...d,
            formulas: d.formulas.length ? d.formulas : ['\\text{State formula before substitution}'],
          }),
        },
      });
    }
  }

  // 8. Missing or unboxed final answer
  if (doc.problem.trim() && !doc.answer.trim()) {
    warnings.push({
      id: nextId('unboxed-answer'),
      rule: 'unboxed-answer',
      severity: 'warning',
      field: 'answer',
      message: 'No final answer specified. Adding a final answer boxes it clearly on the sheet.',
      fix:
        doc.steps.length > 0 && doc.steps[doc.steps.length - 1].rhs.trim()
          ? {
              label: 'Use last step RHS as answer',
              apply: (d) => ({
                ...d,
                answer: d.steps[d.steps.length - 1].rhs.trim(),
              }),
            }
          : undefined,
    });
  }

  // 9. Missing units hint for physics-style word problems
  const mentionsUnits = /\b(velocity|acceleration|force|energy|mass|time|distance|speed|voltage|current|power|frequency|newton|joule|watt|meter|meters|second|seconds|kg|m\/s)\b/i.test(
    `${doc.title} ${doc.problem} ${doc.given.join(' ')}`
  );
  if (mentionsUnits && !doc.units) {
    warnings.push({
      id: nextId('missing-units'),
      rule: 'missing-units',
      severity: 'info',
      field: 'units',
      message: 'This problem appears to involve physical quantities, but no final units are specified.',
    });
  }

  // 10. Unaligned derivation steps with inline '='
  const unalignedIdx = doc.steps.findIndex((s) => !s.align && /(?<![!<>=])=(?!=)/.test(s.rhs));
  if (unalignedIdx !== -1) {
    warnings.push({
      id: nextId('unaligned-step'),
      rule: 'unaligned-steps',
      severity: 'info',
      field: `steps[${unalignedIdx}]`,
      message: `Step ${unalignedIdx + 1} has an unaligned "=" inside the expression. Split LHS and RHS for crisp column alignment.`,
      fix: {
        label: 'Auto-align all "=" steps',
        apply: (d) => ({
          ...d,
          steps: d.steps.map((s) => {
            if (s.align || !s.rhs.includes('=')) return s;
            const eq = s.rhs.indexOf('=');
            return {
              ...s,
              align: '=',
              lhs: s.rhs.slice(0, eq).trim(),
              rhs: s.rhs.slice(eq + 1).trim(),
            };
          }),
        }),
      },
    });
  }

  // 11. Prefer e^{...} superscript notation over \exp(...) / exp(...)
  const expFields = fieldsToScan.filter(
    (item) => item.text && convertExpToPower(item.text) !== item.text
  );
  if (expFields.length > 0) {
    warnings.push({
      id: nextId('prefer-exp-power'),
      rule: 'prefer-exp-power',
      severity: 'info',
      field: expFields[0].field,
      message: `Found \\exp(…) notation in ${expFields.length} field(s). Convert to e^{…} superscript notation for notebook-style readability.`,
      snippet: expFields[0].text,
      fix: {
        label: 'Convert \\exp(…) to e^{…}',
        apply: (d) => mapAllExprs(d, convertExpToPower),
      },
    });
  }

  return warnings;
}

function patchField(doc: NotebookDocument, field: string, transform: (v: string) => string): NotebookDocument {
  if (field === 'problem') {
    return { ...doc, problem: transform(doc.problem) };
  }
  if (field === 'answer') {
    return { ...doc, answer: transform(doc.answer) };
  }
  const formMatch = field.match(/^formulas\[(\d+)\]$/);
  if (formMatch) {
    const i = Number(formMatch[1]);
    return {
      ...doc,
      formulas: doc.formulas.map((f, idx) => (idx === i ? transform(f) : f)),
    };
  }
  const stepMatch = field.match(/^steps\[(\d+)\]\.(lhs|rhs)$/);
  if (stepMatch) {
    const i = Number(stepMatch[1]);
    const prop = stepMatch[2] as 'lhs' | 'rhs';
    return {
      ...doc,
      steps: doc.steps.map((s, idx) => (idx === i ? { ...s, [prop]: transform(s[prop]) } : s)),
    };
  }
  return doc;
}
