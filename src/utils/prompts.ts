import type { PresetId } from '../types';

export interface PromptPack {
  id: PresetId;
  name: string;
  tagline: string;
  bestFor: string;
  prompt: string;
}

export const PROMPT_PACKS: PromptPack[] = [
  {
    id: 'board',
    name: 'Board Exam Strict Prompt',
    tagline: 'Enforces Given, Formula, Step-by-Step Substitution, Units & Boxed Final Answer.',
    bestFor: 'Secondary school, CBSE/ISC/IB/A-Level/AP exams, printable homework sheets',
    prompt: `Solve the following math/physics problem strictly in NotebookMath format. Do not skip intermediate substitutions, and do not add conversational filler.

Rules:
1. Always include explicit headings: Title:, Problem:, Given:, Formula:, Steps:, Answer:, Units: (use "none" if dimensionless), Domain: (if any division, radical, or log appears).
2. Use standard LaTeX with \\frac{a}{b} instead of ambiguous inline "/".
3. Always write differentials (dx, dt, du) on every integral and explicit lower/upper bounds on every summation.
4. Use \\sin, \\cos, \\ln, \\log with backslashes, and write exponentials as e^{...} instead of \\exp(...).
5. Format every line in Steps as: LHS = RHS // short justification.
6. Put the final result alone under Answer: (no prose sentence).

Problem to solve:
[PASTE YOUR PROBLEM HERE]`,
  },
  {
    id: 'lecture',
    name: 'University Lecture Derivation Prompt',
    tagline: 'Clean multi-line aligned derivations with domain conditions, justifications, and LaTeX precision.',
    bestFor: 'Calculus, linear algebra, differential equations, undergraduate STEM notes',
    prompt: `Present a rigorous, textbook-style derivation for the problem below using NotebookMath structured format.

Formatting rules:
- Output sections: Title:, Problem:, Given:, Domain:, Formula:, Steps:, Answer:, Units:.
- State all assumptions and domain restrictions explicitly under Domain:.
- Never omit differentials, integration constants (+ C), limits of integration, or summation indices.
- Write exponentials as e^{...} instead of \\exp(...).
- Write each step on its own line as: LHS = RHS // theorem, rule, or algebraic justification.
- Use \\implies or \\iff where logical equivalence is clearer than "=".
- Output a JSON block matching { id, preset: "lecture", title, problem, given, formulas, steps: [{ align, lhs, rhs, note }], answer, units, domain, warnings: [] } if requested.

Problem:
[PASTE YOUR PROBLEM HERE]`,
  },
  {
    id: 'scratchpad',
    name: 'Compact Scratchpad Prompt',
    tagline: 'High-signal, minimal derivation lines with clean notation and zero fluff.',
    bestFor: 'Rapid exam review, self-testing, error-spotting, quick problem sets',
    prompt: `Give me a concise, zero-fluff NotebookMath solution I can scan in 15 seconds.

Requirements:
- Keep headings: Problem:, Formula:, Steps:, Answer:.
- One algebraic move per line in Steps: LHS = RHS // brief note.
- No ambiguous inline "/" — always use \\frac{num}{den}, and write exponentials as e^{...} instead of \\exp(...).
- Include differentials (dx/dt) and summation bounds.
- Keep final answer clean and exact under Answer:.

Problem:
[PASTE YOUR PROBLEM HERE]`,
  },
];

export const MESSY_LLM_SAMPLES: Array<{ label: string; description: string; raw: string }> = [
  {
    label: 'Messy Definite Integral',
    description: 'Triggers missing dx, ambiguous /, bare trig, and unaligned steps',
    raw: `Sure! Let's solve this step by step:
Problem: Evaluate \\int_0^1 (x^2 + 1/2x)
Steps:
I = \\int_0^1 x^2 + \\int_0^1 1/2x // split integral
[x^3/3 + 1/4x^2]_0^1 // power rule
1/3 + 1/4 - 0 // substitute bounds
7/12 // combine fractions`,
  },
  {
    label: 'Unformatted Kinematics (Physics)',
    description: 'Missing Given/Formula structure, inline units, and unboxed answer',
    raw: `Title: Braking Distance of a Car
Problem: A car moving at 20 m/s decelerates uniformly at 4 m/s^2 until it stops. Find the stopping distance.
Steps:
v^2 = u^2 + 2as // kinematic equation
0 = 20^2 + 2(-4)s // substitute values
8s = 400 // simplify
s = 50 // divide by 8`,
  },
  {
    label: 'Trig & Log Messy Output',
    description: 'Bare sin/cos/ln names, missing domain constraint, unmatched \\left',
    raw: `Title: Derivative of Composite Log Function
Problem: Find f'(x) for f(x) = ln(sin x)
Formula: d/dx ln(u) = 1/u * du/dx
Steps:
f'(x) = 1/sin x * cos x // apply chain rule
f'(x) = cos x / sin x // simplify ratio
f'(x) = cot x // quotient identity
Answer: \\boxed{cot x}`,
  },
];
