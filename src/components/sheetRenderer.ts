import type { NotebookDocument } from '../types';
import { escapeHtml, renderMathHtml, renderMixedTextHtml } from '../utils/katexRender';

export interface SheetRenderOptions {
  hideAnswer: boolean;
  hideSteps: boolean;
  revealAnswerOverride?: boolean;
  revealStepsOverride?: boolean;
  paperSize: 'A4' | 'Letter';
}

const PRESET_META: Record<NotebookDocument['preset'], { kicker: string; label: string }> = {
  board: { kicker: 'Board Exam Sheet', label: 'Board Exam' },
  lecture: { kicker: 'Lecture Derivation', label: 'University Lecture' },
  scratchpad: { kicker: 'Scratchpad', label: 'Compact Scratchpad' },
};

function safePresetId(preset: string): NotebookDocument['preset'] {
  return preset === 'board' || preset === 'lecture' || preset === 'scratchpad' ? preset : 'board';
}

export function renderSheetHtml(doc: NotebookDocument, options: SheetRenderOptions): string {
  const safePreset = safePresetId(doc.preset);
  const meta = PRESET_META[safePreset];
  const answerHidden = options.hideAnswer && !options.revealAnswerOverride;
  const stepsHidden = options.hideSteps && !options.revealStepsOverride;

  const givenHtml =
    doc.given.length > 0 || doc.domain
      ? `
      <section class="sheet-section" aria-label="Given">
        <div class="section-label">Given</div>
        ${
          doc.given.length > 0
            ? `<ul class="given-list">${doc.given
                .map((item) => `<li>${renderMixedTextHtml(item)}</li>`)
                .join('')}</ul>`
            : ''
        }
        ${
          doc.domain
            ? `<div class="domain-note"><strong>Domain:</strong> ${renderMathHtml(doc.domain, false)}</div>`
            : ''
        }
      </section>`
      : '';

  const formulaHtml =
    doc.formulas.length > 0
      ? `
      <section class="sheet-section" aria-label="Formula">
        <div class="section-label">${doc.formulas.length > 1 ? 'Formulas' : 'Formula'}</div>
        <div class="formula-box">
          ${doc.formulas
            .map((f) => `<div class="formula-item">${renderMathHtml(f, true)}</div>`)
            .join('')}
        </div>
      </section>`
      : '';

  const stepsHtml =
    doc.steps.length > 0
      ? `
      <section class="sheet-section" aria-label="Derivation Steps">
        <div class="section-label">${doc.preset === 'lecture' ? 'Derivation' : 'Solution Steps'}</div>
        ${
          stepsHidden
            ? `<div class="steps-masked" id="sheet-reveal-steps" role="button" tabindex="0">
                <span>${doc.steps.length} derivation step(s) hidden for self-testing</span>
                <button type="button" class="btn btn-sm btn-primary" data-action="reveal-steps">Show steps</button>
              </div>`
            : `<table class="steps-table">
                <tbody>
                  ${doc.steps
                    .map(
                      (step, i) => `
                    <tr>
                      <td class="col-num">${i + 1}.</td>
                      <td class="col-lhs">${step.lhs.trim() ? renderMathHtml(step.lhs, false) : ''}</td>
                      <td class="col-op">${step.align ? escapeHtml(step.align) : ''}</td>
                      <td class="col-rhs">${step.rhs.trim() ? renderMathHtml(step.rhs, false) : ''}</td>
                      <td class="col-note">${step.note ? escapeHtml(step.note) : ''}</td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table>`
        }
      </section>`
      : '';

  const answerHtml = doc.answer.trim()
    ? `
      <section class="answer-section" aria-label="Final Answer">
        <span class="section-label" style="margin:0;">Final Answer</span>
        ${
          answerHidden
            ? `<button type="button" class="answer-masked" id="sheet-reveal-answer" data-action="reveal-answer">
                Hidden for self-test · Click to reveal
              </button>`
            : `<div class="answer-box">
                <span>${renderMathHtml(doc.answer, false)}</span>
                ${doc.units ? `<span class="answer-units">${escapeHtml(doc.units)}</span>` : ''}
              </div>`
        }
      </section>`
    : '';

  const metaLineParts = [
    doc.subject || null,
    doc.difficulty || null,
    options.paperSize,
  ].filter(Boolean);

  return `
    <article class="sheet-surface preset-${safePreset}" data-preset="${safePreset}">
      <header class="sheet-header">
        <div>
          <div class="sheet-kicker">${escapeHtml(meta.kicker)}</div>
          <h2 class="sheet-title">${escapeHtml(doc.title || 'Untitled Math Sheet')}</h2>
        </div>
        <div class="sheet-meta-right">
          ${escapeHtml(metaLineParts.join(' · '))}
        </div>
      </header>

      <section class="sheet-section" aria-label="Problem">
        <div class="section-label">Problem</div>
        <div class="problem-box">
          ${
            doc.problem.trim()
              ? renderProblemContent(doc.problem)
              : '<span style="color:var(--ink-muted);font-family:var(--font-ui);font-size:13px;">Paste a problem or messy LLM output on the left to render a structured sheet.</span>'
          }
        </div>
      </section>

      ${givenHtml}
      ${formulaHtml}
      ${stepsHtml}
      ${answerHtml}

      <footer class="sheet-disclaimer">
        <span><strong>Honesty note:</strong> Formatting &amp; notation lints check presentation only — they do not verify mathematical correctness.</span>
        <span>NotebookMath · Local Browser Sheet</span>
      </footer>
    </article>
  `;
}

export function renderProblemSmart(problem: string, displayMode = false): string {
  const trimmed = problem.trim();
  if (!trimmed) return '';
  if (trimmed.includes('$') || trimmed.includes('\\(')) {
    return renderMixedTextHtml(trimmed);
  }
  const withoutCmds = trimmed.replace(/\\[a-zA-Z]+/g, ' ');
  const proseWords = withoutCmds.match(/\b[a-zA-Z]{2,}\b/g) || [];
  const mathTokens = new Set(['dx', 'dy', 'dt', 'du', 'dz', 'sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'ln', 'log', 'lim', 'exp', 'mod']);
  const englishWords = proseWords.filter((w) => !mathTokens.has(w.toLowerCase()));
  if (englishWords.length >= 2) {
    return renderMixedTextHtml(trimmed);
  }
  return renderMathHtml(trimmed, displayMode);
}

function renderProblemContent(problem: string): string {
  return renderProblemSmart(problem, true);
}
