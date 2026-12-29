# NotebookMath

Turn messy AI math outputs into printable study sheets with **Given**, **Formula**, aligned **Steps**, and a boxed **Final Answer**.

- **Static hosting:** Vite + TypeScript + KaTeX bundle deployed on Cloudflare Workers Static Assets.
- **Browser-local drafts:** Drafts stay in `localStorage`. Export or import `.json` backups and share sheets via `#` URL links.
- **Clear scope:** Notation checks flag formatting issues only. They do not verify mathematical correctness.

## Features

- **3 Printable Presets:** *Board Exam* (margin rule, Given/Formula blocks, boxed answer), *University Lecture* (textbook typography, derivation rail, QED marker), and *Compact Scratchpad*.
- **Smart Paste & Structured Form:** Paste rough AI outputs, Markdown (`$`, `$$`, `\(`, `\[`), `\begin{align*}`, or NotebookMath JSON.
- **Notation Checks with One-Click Fixes:** Flags ambiguous inline `/`, missing differentials (`dx`/`dt`), missing summation limits, unbalanced braces or `\left`/`\right`, bare trig/log function names, unstated domains, `\exp(...)`, missing units hints, and unboxed answers.
- **Self-Test Mode:** Hide the final answer or steps and click to reveal them.
- **Exporters:** Print/PDF (`@media print` for A4 & Letter), LaTeX (snippet or standalone `.tex`), Markdown, JSON backup/import, and shareable `#` links.
- **18 Worked Examples:** Static sheets under `public/examples/` across Calculus, Algebra, Physics, Series, Linear Algebra, Trigonometry, Probability, and Differential Equations.
- **Prompt Packs:** Copy-paste prompts tailored to each preset for any AI chat or local model.

## Development

```bash
npm install
npm run dev       # Local dev server
npm test          # Run Vitest unit & fixture tests
npm run build     # Type-check and build static dist/
```

## Deploy to Cloudflare Workers (Free Tier)

```bash
npm run build
npx wrangler deploy
```

Or connect the GitHub repository in Cloudflare Workers Builds with:
- **Build command:** `npm run build`
- **Deploy command:** `npx wrangler deploy`
