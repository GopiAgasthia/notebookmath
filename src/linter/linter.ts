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

const MATH_FN_NAMES = 'arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|sec|csc|cot|ln|log|lim';
const BARE_FN_RE = new RegExp(
  `(\\\\text\\{[^}]*\\})|(?<![\\\\a-zA-Z])(${MATH_FN_NAMES})(?=\\s*[\\(\\^_\\\\a-zA-Z0-9])`,
  'g'
);

const SUP_SUB_ATOM = '(?:_(?:\\{[^}]+\\}|[a-zA-Z0-9]))?(?:\\^(?:\\{[^}]+\\}|[a-zA-Z0-9]))?';
const DIFF_ATOM = `d(?:\\^(?:\\{[^}]+\\}|\\d))?[a-zA-Z](?:\\^\\d)?|\\\\partial\\s*[a-zA-Z]`;
const FN_ATOM = `\\\\?(?:${MATH_FN_NAMES})(?:\\^(?:\\{[^}]+\\}|[a-zA-Z0-9]))?\\s*(?:\\([^()]*\\)|[a-zA-Z0-9]${SUP_SUB_ATOM})`;
const SIMPLE_ATOM = `\\([^()]+\\)|${FN_ATOM}|${DIFF_ATOM}|[0-9]*[a-zA-Z]${SUP_SUB_ATOM}|[0-9]+`;

const SLASH_RE = new RegExp(
  `(https?:\\/\\/[^\\s]+|\\\\text\\{[^}]*\\})|(?<![\\\\\\w^])(${SIMPLE_ATOM})\\s*\\/\\s*(${SIMPLE_ATOM})(?![a-zA-Z])`,
  'g'
);

const PROSE_UNIT_RATIO_RE =
  /^(?:k?m|cm|mm|ft|in|mi|rad|rev|deg|J|N|W|Pa|C|kg|g|mol|L|mL)\s*\/\s*(?:s|min|hr?|m|cm|kg|g|L|mol)(?:\^[0-9]+)?$/;

function hasProseWords(expr: string): boolean {
  const stripped = expr
    .replace(/\\text\{[^}]*\}/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ');
  const mathWords = new Set(['sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'lim', 'exp', 'for', 'and']);
  const words = (stripped.match(/\b[a-zA-Z]{4,}\b/g) || []).filter(
    (w) => !mathWords.has(w.toLowerCase())
  );
  return words.length >= 2;
}

function replaceBareMathFunctions(expr: string): string {
  // Replace bare sin/cos/tan/sec/csc/cot/ln/log/lim outside \text{...}, including before \frac
  return expr.replace(BARE_FN_RE, (full, textBlock: string | undefined, fn: string | undefined) => {
    if (textBlock) return textBlock;
    return fn ? `\\${fn}` : full;
  });
}

function normalizeFracPart(part: string): string {
  const unwrapped = part.trim().replace(/^\((.+)\)$/, '$1');
  return replaceBareMathFunctions(unwrapped);
}

function suggestFracFix(expr: string): string {
  const prose = hasProseWords(expr);
  return expr.replace(
    SLASH_RE,
    (full, skipped: string | undefined, num: string | undefined, den: string | undefined) => {
      if (skipped) return skipped;
      if (!num || !den) return full;
      // Preserve common unit rates inside plain prose (e.g., "moving at 20 m/s decelerates at 4 m/s^2")
      if (prose && PROSE_UNIT_RATIO_RE.test(full.trim())) {
        return full;
      }
      return `\\frac{${normalizeFracPart(num)}}{${normalizeFracPart(den)}}`;
    }
  );
}

function findAmbiguousSlash(expr: string): string | null {
  const prose = hasProseWords(expr);
  SLASH_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SLASH_RE.exec(expr)) !== null) {
    if (m[1]) continue; // URL or \text{...}
    const candidate = m[0].trim();
    if (prose && PROSE_UNIT_RATIO_RE.test(candidate)) continue;
    return candidate;
  }
  return null;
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

  // 4. Bare trig/log function names (sin x -> \sin x) — run BEFORE fraction rewrite
  // so trig/log commands stay intact when converting ratios like 1/sin x -> \frac{1}{\sin x}.
  const bareFnFields = fieldsToScan.filter(
    (item) => item.text && replaceBareMathFunctions(item.text) !== item.text
  );
  if (bareFnFields.length > 0) {
    warnings.push({
      id: nextId('bare-trig-log'),
      rule: 'bare-function-name',
      severity: 'info',
      field: bareFnFields[0].field,
      message: `Found unescaped math function names (e.g., sin, cos, ln, log) in ${bareFnFields.length} field(s). Use \\sin, \\cos, \\ln so function names render upright instead of italic.`,
      snippet: bareFnFields[0].text,
      fix: {
        label: 'Escape all math functions',
        apply: (d) => mapAllExprs(d, replaceBareMathFunctions),
      },
    });
  }

  // 5. Ambiguous inline `/` division
  for (const item of fieldsToScan) {
    if (!item.text) continue;
    const hit = findAmbiguousSlash(item.text);
    if (hit && suggestFracFix(item.text) !== item.text) {
      warnings.push({
        id: nextId('ambiguous-slash'),
        rule: 'ambiguous-slash',
        severity: 'warning',
        field: item.field,
        message: `Ambiguous inline division "${hit}" in ${item.field}. Prefer explicit \\frac{num}{den} notation.`,
        snippet: hit,
        fix: {
          label: 'Convert "/" to \\frac{…}{…}',
          apply: (d) => patchField(d, item.field, suggestFracFix),
        },
      });
    }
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
      message: `Found \\exp(…) notation in ${expFields.length} field(s). Write as e^{…} instead of \\exp(…) so exponents are easier to scan.`,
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
