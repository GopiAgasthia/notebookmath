# NotebookMath

**Human-Style Math Formatter & Study-Sheet Studio** — turn raw, robotic LLM math outputs into clean, printable, notebook-grade study sheets with explicit *Given*, *Formula*, aligned *Steps*, and boxed *Final Answer* structure.

- **Zero backend & $0 fixed hosting:** Static Vite + TypeScript + KaTeX bundle for Cloudflare Pages Free Tier.
- **Privacy-first:** All drafts stay in browser `localStorage`; optional JSON backup/restore and client-side URL-hash sharing.
- **Honest formatting:** Notation linting flags presentation issues (not mathematical correctness).

## Features

- **3 Printable Presets:** *Board Exam* (margin line, Given/Formula blocks, boxed answer), *University Lecture* (textbook typography, derivation rail, QED marker), and *Compact Scratchpad*.
- **Smart Paste & Structured Form:** Ingest messy LLM outputs, Markdown (`$`, `$$`, `\(`, `\[`), `\begin{align*}`, or NotebookMath JSON.
- **Notation Linter with One-Click Fixes:** Detects ambiguous inline `/`, missing differentials (`dx`/`dt`), missing summation limits, unbalanced braces/`\left`–`\right`, bare trig/log function names, unstated domains, missing units hints, and unboxed answers.
- **Study Self-Test Mode:** Toggle *Hide Final Answer* and *Hide Steps* with click-to-reveal.
- **Exporters:** Print/PDF (`@media print` for A4 & Letter), copy-as-LaTeX (snippet or standalone `.tex`), copy-as-Markdown, JSON backup/import, and shareable URL hashes.
- **18 Worked Examples:** Curated static sheets under `public/examples/` across Calculus, Algebra, Physics, Series, Linear Algebra, Trigonometry, Probability, and Differential Equations.
- **Notebook-Strict Prompt Packs:** Ready-to-copy prompts tailored to each preset for BYO-LLM workflows.

## Development

```bash
npm install
npm run dev       # Local dev server
npm test          # Run Vitest unit & fixture tests
npm run build     # Type-check and build static dist/
```

## Deploy to Cloudflare Pages (Free Tier)

```bash
npm run build
npx wrangler pages deploy dist --project-name=notebookmath
```

Or connect the GitHub repository in Cloudflare Pages with:
- **Build command:** `npm run build`
- **Build output directory:** `dist`
