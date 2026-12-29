import type { AlignmentOperator, NotebookDocument, ParseDiagnostic, ParseResult, PresetId, StepItem } from '../types';

const ALIGN_PATTERNS: Array<{ re: RegExp; op: AlignmentOperator }> = [
  { re: /\\iff|<=>|⟺/, op: '⟺' },
  { re: /\\implies|=>|⇒/, op: '⇒' },
  { re: /\\to|->|→/, op: '→' },
  { re: /\\approx|≈/, op: '≈' },
  { re: /\\leq|\\le|<=|≤/, op: '≤' },
  { re: /\\geq|\\ge|>=|≥/, op: '≥' },
  { re: /=/, op: '=' },
];

export function stripMathDelimiters(input: string): string {
  let s = input.trim();
  // Remove outer display delimiters first
  if (s.startsWith('$$') && s.endsWith('$$') && s.length >= 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('\\[') && s.endsWith('\\]') && s.length >= 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('\\(') && s.endsWith('\\)') && s.length >= 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('$') && s.endsWith('$') && s.length >= 2 && s.indexOf('$', 1) === s.length - 1) {
    s = s.slice(1, -1).trim();
  }
  // Remove wrapping \boxed{...} for pure answer field display/storage
  return s;
}

export function normalizeDelimitersInText(input: string): { normalized: string; diagnostics: ParseDiagnostic[] } {
  const diagnostics: ParseDiagnostic[] = [];
  let text = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Detect unmatched \[ \] or \( \)
  const openBracket = (text.match(/\\\[/g) || []).length;
  const closeBracket = (text.match(/\\\]/g) || []).length;
  if (openBracket !== closeBracket) {
    diagnostics.push({
      severity: 'warning',
      message: `Unmatched display delimiters: found ${openBracket} "\\[" and ${closeBracket} "\\]".`,
    });
  }

  const openParen = (text.match(/\\\(/g) || []).length;
  const closeParen = (text.match(/\\\)/g) || []).length;
  if (openParen !== closeParen) {
    diagnostics.push({
      severity: 'warning',
      message: `Unmatched inline delimiters: found ${openParen} "\\(" and ${closeParen} "\\)".`,
    });
  }

  // Convert \[...\] -> $$...$$ and \(...\) -> $...$
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `$$${inner.trim()}$$`);
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);

  // Check $$ balance
  const displayMatches = text.match(/\$\$/g) || [];
  if (displayMatches.length % 2 !== 0) {
    diagnostics.push({
      severity: 'warning',
      message: `Unmatched display math delimiter "$$" (${displayMatches.length} found).`,
    });
  }

  // Check single $ balance after removing $$ and escaped \$
  const withoutDisplay = text.replace(/\$\$/g, '').replace(/\\\$/g, '');
  const singleDollars = (withoutDisplay.match(/\$/g) || []).length;
  if (singleDollars % 2 !== 0) {
    diagnostics.push({
      severity: 'warning',
      message: `Unmatched inline math delimiter "$" (${singleDollars} found).`,
    });
  }

  return { normalized: text, diagnostics };
}

/**
 * Splits a single derivation line into aligned { align, lhs, rhs, note }.
 * Supports inline comments separated by `//`, `#`, `\quad`, `\text{...}`, or trailing `(note)`.
 */
export function parseStepLine(rawLine: string): StepItem {
  let line = rawLine.trim();
  // Strip leading bullet or step numbers like "1.", "Step 2:", "-", "*"
  line = line
    .replace(/^(?:step\s*\d+\s*[:.)]\s*|\d+[.)]\s*|[-*•]\s+)/i, '')
    .trim();

  let note = '';

  // Extract trailing explicit note separated by `//` or `|`
  const pipeComment = line.match(/\s*(?:\/\/|\|)\s*(.+)$/);
  if (pipeComment && !pipeComment[0].includes('http')) {
    note = pipeComment[1].trim();
    line = line.slice(0, pipeComment.index).trim();
  }

  // Extract trailing parenthetical explanation outside math braces if descriptive (has >= 2 words or known verbs)
  if (!note) {
    const trailingParen = line.match(/^(.*?)\s*\(([A-Za-z][A-Za-z0-9\s,'\-./+=]{3,})\)\s*$/);
    if (trailingParen) {
      const candidateNote = trailingParen[2].trim();
      const before = trailingParen[1].trim();
      // Only treat as annotation if before has an operator or math delimiters and note looks like prose
      if (/[=≈→⇒$]|\\[a-zA-Z]+/.test(before) && /\s/.test(candidateNote)) {
        note = candidateNote;
        line = before;
      }
    }
  }

  // Extract trailing \text{...} preceded by \quad or \qquad
  if (!note) {
    const quadText = line.match(/^(.*?)\s*\\q?quad\s*\\text\{([^}]+)\}\s*\$*$/);
    if (quadText) {
      note = quadText[2].trim();
      line = quadText[1].trim();
    }
  }

  // Unwrap \begin{aligned} line endings \\
  line = line.replace(/\\\\\s*$/, '').trim();
  // Handle explicit & alignment marker from LaTeX align environments
  if (line.includes('&')) {
    const ampIdx = line.indexOf('&');
    const lhs = stripMathDelimiters(line.slice(0, ampIdx).trim());
    let rest = line.slice(ampIdx + 1).trim();
    for (const { re, op } of ALIGN_PATTERNS) {
      const m = rest.match(new RegExp(`^(${re.source})\\s*([\\s\\S]*)$`));
      if (m) {
        return {
          align: op,
          lhs,
          rhs: stripMathDelimiters(m[2].trim()),
          note,
        };
      }
    }
    return { align: '=', lhs, rhs: stripMathDelimiters(rest), note };
  }

  const mathLine = stripMathDelimiters(line);

  // Scan for top-level alignment operator (outside { ... })
  let depth = 0;
  let splitIdx = -1;
  let splitLen = 0;
  let matchedOp: AlignmentOperator = '';

  const tokenCandidates: Array<{ token: string; op: AlignmentOperator }> = [
    { token: '\\iff', op: '⟺' },
    { token: '\\implies', op: '⇒' },
    { token: '\\approx', op: '≈' },
    { token: '\\leq', op: '≤' },
    { token: '\\geq', op: '≥' },
    { token: '\\le', op: '≤' },
    { token: '\\ge', op: '≥' },
    { token: '\\to', op: '→' },
    { token: '<=>', op: '⟺' },
    { token: '=>', op: '⇒' },
    { token: '->', op: '→' },
    { token: '<=', op: '≤' },
    { token: '>=', op: '≥' },
    { token: '⟺', op: '⟺' },
    { token: '⇒', op: '⇒' },
    { token: '→', op: '→' },
    { token: '≈', op: '≈' },
    { token: '≤', op: '≤' },
    { token: '≥', op: '≥' },
    { token: '=', op: '=' },
  ];

  for (let i = 0; i < mathLine.length; i++) {
    const ch = mathLine[i];
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      for (const cand of tokenCandidates) {
        if (mathLine.startsWith(cand.token, i)) {
          // Avoid splitting subscript limits like _{n=1} or \frac{...}{...}
          // Skip `=` immediately following `_` or `^`
          const prev = i > 0 ? mathLine[i - 1] : '';
          if (cand.token === '=' && (prev === '!' || prev === '<' || prev === '>')) continue;
          // Ensure LaTeX keyword isn't a prefix of a longer command (e.g. \le vs \left)
          if (cand.token.startsWith('\\')) {
            const nextChar = mathLine[i + cand.token.length] ?? '';
            if (/[a-zA-Z]/.test(nextChar)) continue;
          }
          splitIdx = i;
          splitLen = cand.token.length;
          matchedOp = cand.op;
          break;
        }
      }
      if (splitIdx !== -1) break;
    }
  }

  if (splitIdx !== -1) {
    const lhs = mathLine.slice(0, splitIdx).trim();
    const rhs = mathLine.slice(splitIdx + splitLen).trim();
    if (rhs.length > 0) {
      return { align: matchedOp, lhs, rhs, note };
    }
  }

  return { align: '', lhs: '', rhs: mathLine, note };
}

export function extractBoxed(text: string): string {
  const m = text.match(/\\boxed\{([\s\S]*)\}/);
  return m ? m[1].trim() : text.trim();
}

export function createEmptyDocument(preset: PresetId = 'board'): NotebookDocument {
  return {
    id: `sheet-${Date.now().toString(36)}`,
    preset,
    title: 'Untitled Math Sheet',
    problem: '',
    given: [],
    formulas: [],
    steps: [],
    answer: '',
    units: null,
    domain: null,
    warnings: [],
    updatedAt: new Date().toISOString(),
  };
}

const VALID_PRESETS = new Set<PresetId>(['board', 'lecture', 'scratchpad']);
const VALID_ALIGN_OPS = new Set<AlignmentOperator>(['=', '≈', '≤', '≥', '<', '>', '→', '⇒', '⟺', '']);
const VALID_DIFFICULTIES = new Set(['Foundation', 'Intermediate', 'Advanced']);

/**
 * Validates and normalizes untrusted JSON into a safe NotebookDocument.
 * Drops non-string array entries, coerces step fields, and allowlists enum values
 * to prevent prototype pollution, type errors, or attribute injection.
 */
export function sanitizeDocument(raw: unknown, fallbackPreset: PresetId = 'board'): NotebookDocument | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const parsed = raw as Record<string, unknown>;
  if (
    typeof parsed.problem !== 'string' &&
    !Array.isArray(parsed.steps) &&
    typeof parsed.title !== 'string'
  ) {
    return null;
  }

  const preset: PresetId =
    typeof parsed.preset === 'string' && VALID_PRESETS.has(parsed.preset as PresetId)
      ? (parsed.preset as PresetId)
      : fallbackPreset;

  const difficulty =
    typeof parsed.difficulty === 'string' && VALID_DIFFICULTIES.has(parsed.difficulty)
      ? (parsed.difficulty as NotebookDocument['difficulty'])
      : undefined;

  const steps: StepItem[] = Array.isArray(parsed.steps)
    ? parsed.steps
        .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === 'object' && !Array.isArray(s))
        .map((s) => ({
          align:
            typeof s.align === 'string' && VALID_ALIGN_OPS.has(s.align as AlignmentOperator)
              ? (s.align as AlignmentOperator)
              : '=',
          lhs: typeof s.lhs === 'string' ? s.lhs : s.lhs != null ? String(s.lhs) : '',
          rhs: typeof s.rhs === 'string' ? s.rhs : s.rhs != null ? String(s.rhs) : '',
          note: typeof s.note === 'string' ? s.note : s.note != null ? String(s.note) : '',
        }))
    : [];

  return {
    id:
      typeof parsed.id === 'string' && parsed.id.trim()
        ? parsed.id.trim().slice(0, 128)
        : `sheet-${Date.now().toString(36)}`,
    preset,
    title: typeof parsed.title === 'string' ? parsed.title : 'Imported Sheet',
    subject: typeof parsed.subject === 'string' ? parsed.subject : undefined,
    difficulty,
    problem: typeof parsed.problem === 'string' ? parsed.problem : '',
    given: Array.isArray(parsed.given) ? parsed.given.filter((g): g is string => typeof g === 'string' && g.length > 0) : [],
    formulas: Array.isArray(parsed.formulas)
      ? parsed.formulas.filter((f): f is string => typeof f === 'string' && f.length > 0)
      : [],
    steps,
    answer: typeof parsed.answer === 'string' ? parsed.answer : '',
    units: typeof parsed.units === 'string' ? parsed.units : null,
    domain: typeof parsed.domain === 'string' ? parsed.domain : null,
    warnings: [],
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
  };
}

export function parseDocumentInput(rawInput: string, preset: PresetId = 'board'): ParseResult {
  const trimmed = rawInput.trim();
  const diagnostics: ParseDiagnostic[] = [];

  if (!trimmed) {
    return {
      document: createEmptyDocument(preset),
      diagnostics: [],
      sourceFormat: 'raw-llm',
    };
  }

  // 1. Try JSON NotebookDocument directly
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const doc = sanitizeDocument(parsed, preset);
      if (doc) {
        return { document: doc, diagnostics, sourceFormat: 'json' };
      }
    } catch {
      diagnostics.push({
        severity: 'warning',
        message: 'Input looked like JSON but could not be parsed as valid JSON. Falling back to text parser.',
      });
    }
  }

  // 2. Normalize math delimiters across raw text / Markdown / LLM output
  const { normalized, diagnostics: delimDiags } = normalizeDelimitersInText(trimmed);
  diagnostics.push(...delimDiags);

  const lines = normalized.split('\n');
  let title = '';
  const problemLines: string[] = [];
  const givenLines: string[] = [];
  const formulaLines: string[] = [];
  const stepLines: string[] = [];
  const answerLines: string[] = [];
  let units: string | null = null;
  let domain: string | null = null;

  type Section = 'none' | 'problem' | 'given' | 'formulas' | 'steps' | 'answer' | 'units' | 'domain';
  let current: Section = 'none';
  let sawExplicitSection = false;
  let inAlignEnv = false;

  const sectionMatchers: Array<{ section: Section; re: RegExp }> = [
    { section: 'problem', re: /^(?:#{1,4}\s*|\*{1,2})?(?:problem|question|task|evaluate|solve|find|prove)\s*(?:statement)?\s*(?:\*{1,2})?\s*[:\-]\s*(.*)$/i },
    { section: 'given', re: /^(?:#{1,4}\s*|\*{1,2})?(?:given|known|parameters|data|assumptions)\s*(?:\*{1,2})?\s*[:\-]\s*(.*)$/i },
    { section: 'formulas', re: /^(?:#{1,4}\s*|\*{1,2})?(?:formulas?|rules?|identit(?:y|ies)|recall|theorem|concept)\s*(?:used)?\s*(?:\*{1,2})?\s*[:\-]\s*(.*)$/i },
    { section: 'steps', re: /^(?:#{1,4}\s*|\*{1,2})?(?:steps?|solution|derivation|working|calculation|proof|substitution)\s*(?:\*{1,2})?\s*[:\-]\s*(.*)$/i },
    { section: 'answer', re: /^(?:#{1,4}\s*|\*{1,2})?(?:final\s+answer|answer|result|therefore|hence)\s*(?:\*{1,2})?\s*[:\-]\s*(.*)$/i },
    { section: 'units', re: /^(?:#{1,4}\s*|\*{1,2})?(?:units?)\s*(?:\*{1,2})?\s*[:\-]\s*(.*)$/i },
    { section: 'domain', re: /^(?:#{1,4}\s*|\*{1,2})?(?:domain|conditions?|constraints?)\s*(?:\*{1,2})?\s*[:\-]\s*(.*)$/i },
  ];

  // Also accept Markdown heading-only lines like "## Solution"
  const headingOnlyMatchers: Array<{ section: Section; re: RegExp }> = [
    { section: 'problem', re: /^#{1,4}\s*(?:problem|question)\s*$/i },
    { section: 'given', re: /^#{1,4}\s*(?:given|known|parameters)\s*$/i },
    { section: 'formulas', re: /^#{1,4}\s*(?:formulas?|rules?|identities|recall)\s*$/i },
    { section: 'steps', re: /^#{1,4}\s*(?:steps?|solution|derivation|working)\s*$/i },
    { section: 'answer', re: /^#{1,4}\s*(?:final\s+answer|answer|result)\s*$/i },
    { section: 'units', re: /^#{1,4}\s*(?:units?)\s*$/i },
    { section: 'domain', re: /^#{1,4}\s*(?:domain|conditions?)\s*$/i },
  ];

  const pushToSection = (sec: Section, value: string) => {
    const clean = value.trim();
    if (!clean) return;
    if (sec === 'problem') problemLines.push(clean);
    else if (sec === 'given') givenLines.push(clean.replace(/^[-*•]\s+/, '').trim());
    else if (sec === 'formulas') formulaLines.push(stripMathDelimiters(clean.replace(/^[-*•]\s+/, '').trim()));
    else if (sec === 'steps') stepLines.push(clean);
    else if (sec === 'answer') answerLines.push(clean);
    else if (sec === 'units') units = clean;
    else if (sec === 'domain') domain = clean;
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    if (!line) continue;

    // Handle \begin{align*} ... \end{align*} blocks inside steps
    if (/\\begin\{align\*?|\\begin\{aligned\}/.test(line)) {
      inAlignEnv = true;
      current = 'steps';
      sawExplicitSection = true;
      const inlineAfter = line.replace(/\\begin\{align\*?\}|\\begin\{aligned\}/g, '').trim();
      if (inlineAfter) {
        inlineAfter.split(/\\\\/).forEach((part) => pushToSection('steps', part));
      }
      continue;
    }
    if (/\\end\{align\*?\}|\\end\{aligned\}/.test(line)) {
      const inlineBefore = line.replace(/\\end\{align\*?\}|\\end\{aligned\}/g, '').trim();
      if (inlineBefore) {
        inlineBefore.split(/\\\\/).forEach((part) => pushToSection('steps', part));
      }
      inAlignEnv = false;
      continue;
    }
    if (inAlignEnv) {
      line.split(/\\\\/).forEach((part) => pushToSection('steps', part));
      continue;
    }

    // Markdown title `# Title` when it's not a section header
    const titleMatch = line.match(/^#{1,2}\s+(.+)$/);
    if (titleMatch && !title && !headingOnlyMatchers.some((hm) => hm.re.test(line))) {
      title = titleMatch[1].trim();
      continue;
    }

    // Inline labeled title
    const labelTitle = line.match(/^(?:\*{1,2})?title(?:\*{1,2})?\s*:\s*(.+)$/i);
    if (labelTitle && !title) {
      title = labelTitle[1].trim();
      continue;
    }

    // Explicit section header with optional inline value
    let matchedSection = false;
    for (const sm of sectionMatchers) {
      const m = line.match(sm.re);
      if (m) {
        // Guard against conversational words like "Find x" without a colon: our regex requires `:` or `-`
        current = sm.section;
        sawExplicitSection = true;
        matchedSection = true;
        if (m[1]) {
          // Special case: "Title: ..." handled above. For "Problem: Evaluate ...", keep rest
          pushToSection(sm.section, m[1]);
        }
        break;
      }
    }
    if (matchedSection) continue;

    for (const hm of headingOnlyMatchers) {
      if (hm.re.test(line)) {
        current = hm.section;
        sawExplicitSection = true;
        matchedSection = true;
        break;
      }
    }
    if (matchedSection) continue;

    // Detect boxed answer anywhere in messy LLM output
    if (/\\boxed\{/.test(line) && current !== 'answer') {
      const boxed = extractBoxed(line);
      answerLines.push(boxed);
      continue;
    }

    // Skip pure $$ fence lines
    if (line === '$$') continue;

    // Append to active section or default flow
    if (current !== 'none') {
      pushToSection(current, line);
    } else {
      // Skip conversational LLM filler like "Sure! Let's solve this step by step:"
      if (/^(?:let'?s|sure|here(?:'s| is)|certainly|of course|okay|alright|great)[,!\s]/i.test(line) && !/[=≈→⇒$]|\\[a-zA-Z]+/.test(line)) {
        continue;
      }
      // Unlabeled messy LLM output heuristic:
      // First line with a question/evaluate/solve/integral becomes problem; subsequent equation lines become steps.
      if (problemLines.length === 0) {
        problemLines.push(line);
      } else {
        stepLines.push(line);
      }
    }
  }

  // Build steps, splitting compound lines joined by `$$` or multiple `\\`
  const steps: StepItem[] = [];
  for (const sLine of stepLines) {
    // Handle conversational LLM filler lines containing prose + equation
    const parts = sLine.split(/\\\\/).map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      // Skip pure filler like "Let's solve this step by step:"
      if (/^(?:let'?s|sure|here(?:'s| is)|now we|next,? we|okay|great)[,!\s]/i.test(part) && !/[=≈→⇒$]|\\[a-zA-Z]+/.test(part)) {
        continue;
      }
      steps.push(parseStepLine(part));
    }
  }

  // Clean up problem text: keep single inline math or raw LaTeX cleanly
  const problem = problemLines.join(' ').trim();

  // If answer wasn't explicitly marked, leave empty so linter flags it honestly
  let answer = answerLines.length > 0 ? stripMathDelimiters(extractBoxed(answerLines.join(' '))) : '';

  // Clean up "Therefore, x = 5" inside answer field
  answer = answer.replace(/^(?:therefore|thus|hence|so)[,:]?\s*/i, '').replace(/\.$/, '').trim();

  // Fallback smart title
  if (!title) {
    if (problem.length > 0 && problem.length <= 44 && !/\\[a-zA-Z]+/.test(problem)) {
      title = problem;
    } else if (/\\int/.test(problem)) {
      title = 'Integral Evaluation';
    } else if (/\\sum/.test(problem)) {
      title = 'Summation Sheet';
    } else if (/\\lim/.test(problem)) {
      title = 'Limit Evaluation';
    } else if (/\\frac\{d/.test(problem)) {
      title = 'Derivative Sheet';
    } else {
      title = 'Formatted Math Sheet';
    }
  }

  const doc: NotebookDocument = {
    id: `sheet-${Date.now().toString(36)}`,
    preset,
    title,
    problem: stripMathDelimiters(problem),
    given: givenLines,
    formulas: formulaLines,
    steps,
    answer,
    units,
    domain,
    warnings: [],
    updatedAt: new Date().toISOString(),
  };

  if (!sawExplicitSection && stepLines.length > 0) {
    diagnostics.push({
      severity: 'info',
      message: 'Auto-detected unstructured LLM output: first line mapped to Problem and remaining lines to Steps. Use labels (Given:, Formula:, Answer:) or the Structured Editor to refine.',
    });
  }

  return {
    document: doc,
    diagnostics,
    sourceFormat: sawExplicitSection ? 'structured-text' : 'raw-llm',
  };
}
