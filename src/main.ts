import 'katex/dist/katex.min.css';
import './styles/base.css';
import './presets/board.css';
import './presets/lecture.css';
import './presets/scratchpad.css';
import './presets/print.css';

import type {
  AlignmentOperator,
  ExampleMeta,
  LintWarning,
  NotebookDocument,
  PaperSize,
  ParseDiagnostic,
  PresetId,
} from './types';
import { createEmptyDocument, parseDocumentInput } from './parser/parser';
import { lintDocument } from './linter/linter';
import {
  decodeDocumentFromHash,
  exportToJson,
  exportToLatex,
  exportToMarkdown,
  encodeDocumentToHash,
} from './exporter/exporters';
import {
  deleteDraft,
  loadDrafts,
  loadSettings,
  saveSettings,
  upsertDraft,
} from './storage';
import { renderProblemSmart, renderSheetHtml } from './components/sheetRenderer';
import {
  type ExportTab,
  renderExportModalHtml,
  triggerFileDownload,
} from './components/exportModal';
import { escapeHtml, renderMathHtml } from './utils/katexRender';
import { MESSY_LLM_SAMPLES, PROMPT_PACKS } from './utils/prompts';

type ViewId = 'studio' | 'examples' | 'prompts';
type EditorMode = 'paste' | 'structured';
type MobilePane = 'editor' | 'preview';

const DEFAULT_RAW_EXAMPLE = `Title: Definite Integral Example
Problem: \\int_0^1 x^2 \\, dx
Given:
- Lower limit: $a = 0$
- Upper limit: $b = 1$
Formula: \\int x^n \\, dx = \\frac{x^{n+1}}{n+1} + C
Steps:
I = \\left[\\frac{x^3}{3}\\right]_0^1 // Apply power rule
= \\frac{1^3}{3} - \\frac{0^3}{3} // Substitute bounds
= \\frac{1}{3} // Simplify fraction
Answer: \\frac{1}{3}`;

const ALIGN_OPTIONS: AlignmentOperator[] = ['=', '≈', '≤', '≥', '<', '>', '→', '⇒', '⟺', ''];

interface AppState {
  view: ViewId;
  editorMode: EditorMode;
  mobilePane: MobilePane;
  lintOpen: boolean;
  paperSize: PaperSize;
  hideAnswer: boolean;
  hideSteps: boolean;
  revealAnswerOverride: boolean;
  revealStepsOverride: boolean;
  rawText: string;
  parseDiagnostics: ParseDiagnostic[];
  doc: NotebookDocument;
  warnings: LintWarning[];
  drafts: NotebookDocument[];
  examples: ExampleMeta[];
  exampleDocs: Record<string, NotebookDocument>;
  exampleSearch: string;
  exampleSubject: string;
  exportModalOpen: boolean;
  exportTab: ExportTab;
  standaloneLatex: boolean;
  toastTimer: number | null;
}

const initialSettings = loadSettings();
const savedDrafts = loadDrafts();
const hashDoc = decodeDocumentFromHash(window.location.hash);

function docToRawText(doc: NotebookDocument): string {
  const lines: string[] = [];
  if (doc.title) lines.push(`Title: ${doc.title}`);
  if (doc.problem) lines.push(`Problem: ${doc.problem}`);
  if (doc.given.length) {
    lines.push('Given:');
    doc.given.forEach((g) => lines.push(`- ${g}`));
  }
  if (doc.domain) lines.push(`Domain: ${doc.domain}`);
  if (doc.formulas.length) {
    lines.push('Formula:');
    doc.formulas.forEach((f) => lines.push(f));
  }
  if (doc.steps.length) {
    lines.push('Steps:');
    doc.steps.forEach((s) => {
      const prefix = s.align ? `${s.lhs} ${s.align} `.trimStart() : '';
      const note = s.note ? ` // ${s.note}` : '';
      lines.push(`${prefix}${s.rhs}${note}`);
    });
  }
  if (doc.answer) lines.push(`Answer: ${doc.answer}`);
  if (doc.units) lines.push(`Units: ${doc.units}`);
  return lines.join('\n');
}

function getInitialDoc(): { doc: NotebookDocument; raw: string; diagnostics: ParseDiagnostic[] } {
  if (hashDoc) {
    return { doc: hashDoc, raw: docToRawText(hashDoc), diagnostics: [] };
  }
  if (initialSettings.activeDraftId) {
    const found = savedDrafts.find((d) => d.id === initialSettings.activeDraftId);
    if (found) {
      return { doc: found, raw: docToRawText(found), diagnostics: [] };
    }
  }
  if (savedDrafts.length > 0) {
    return { doc: savedDrafts[0], raw: docToRawText(savedDrafts[0]), diagnostics: [] };
  }
  const parsed = parseDocumentInput(DEFAULT_RAW_EXAMPLE, initialSettings.preset);
  parsed.document.id = 'prob-001';
  parsed.document.subject = 'Calculus';
  parsed.document.difficulty = 'Foundation';
  return { doc: parsed.document, raw: DEFAULT_RAW_EXAMPLE, diagnostics: parsed.diagnostics };
}

const init = getInitialDoc();

const state: AppState = {
  view: 'studio',
  editorMode: 'paste',
  mobilePane: 'preview',
  lintOpen: true,
  paperSize: initialSettings.paperSize,
  hideAnswer: initialSettings.hideAnswer,
  hideSteps: initialSettings.hideSteps,
  revealAnswerOverride: false,
  revealStepsOverride: false,
  rawText: init.raw,
  parseDiagnostics: init.diagnostics,
  doc: init.doc,
  warnings: lintDocument(init.doc),
  drafts: savedDrafts.length ? savedDrafts : upsertDraft(init.doc),
  examples: [],
  exampleDocs: {},
  exampleSearch: '',
  exampleSubject: 'All',
  exportModalOpen: false,
  exportTab: 'latex',
  standaloneLatex: false,
  toastTimer: null,
};

const appEl = document.getElementById('app')!;
let pageSizeStyleEl: HTMLStyleElement | null = null;

function applyPageSizeStyle(): void {
  if (!pageSizeStyleEl) {
    pageSizeStyleEl = document.createElement('style');
    document.head.appendChild(pageSizeStyleEl);
  }
  pageSizeStyleEl.textContent = `@media print { @page { size: ${state.paperSize.toLowerCase()} portrait; margin: 14mm; } }`;
}

function showToast(message: string): void {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  if (state.toastTimer) window.clearTimeout(state.toastTimer);
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  document.body.appendChild(el);
  state.toastTimer = window.setTimeout(() => {
    el.remove();
    state.toastTimer = null;
  }, 2400);
}

function persistState(): void {
  state.warnings = lintDocument(state.doc);
  state.drafts = upsertDraft(state.doc);
  saveSettings({
    activeDraftId: state.doc.id,
    paperSize: state.paperSize,
    preset: state.doc.preset,
    hideAnswer: state.hideAnswer,
    hideSteps: state.hideSteps,
  });
}

async function copyText(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${label} copied to clipboard`);
  } catch {
    // Fallback textarea copy
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(`${label} copied to clipboard`);
  }
}

async function loadExamplesCatalog(): Promise<void> {
  try {
    const res = await fetch('./examples/index.json');
    if (!res.ok) return;
    const list = (await res.json()) as ExampleMeta[];
    state.examples = list;
    // Load JSON sheets in parallel for rich card math previews
    await Promise.all(
      list.map(async (meta) => {
        try {
          const r = await fetch(`./examples/${meta.file}`);
          if (r.ok) {
            state.exampleDocs[meta.id] = (await r.json()) as NotebookDocument;
          }
        } catch {
          // Ignore individual fetch errors
        }
      })
    );
    if (state.view === 'examples') renderApp();
  } catch {
    // Ignore when running offline without examples
  }
}

function updateLiveRegionsOnly(): void {
  // Update preview, lint drawer, lint pill, and draft selector WITHOUT clobbering input focus
  const previewContainer = document.getElementById('sheet-preview-frame');
  if (previewContainer) {
    previewContainer.className = `paper-frame ${state.paperSize === 'Letter' ? 'paper-letter' : ''}`;
    previewContainer.innerHTML = renderSheetHtml(state.doc, {
      hideAnswer: state.hideAnswer,
      hideSteps: state.hideSteps,
      revealAnswerOverride: state.revealAnswerOverride,
      revealStepsOverride: state.revealStepsOverride,
      paperSize: state.paperSize,
    });
    bindPreviewRevealActions(previewContainer);
  }

  const lintPill = document.getElementById('lint-pill-btn');
  if (lintPill) {
    const { cls, label } = getLintSummary(state.warnings);
    lintPill.className = `lint-pill-btn ${cls}`;
    lintPill.innerHTML = `<span class="lint-dot"></span><span>${escapeHtml(label)}</span>`;
  }

  const lintDrawerBody = document.getElementById('lint-drawer-body');
  if (lintDrawerBody) {
    lintDrawerBody.innerHTML = renderLintItemsHtml(state.warnings);
    bindLintFixActions(lintDrawerBody);
  }

  const diagList = document.getElementById('parse-diag-list');
  if (diagList) {
    diagList.innerHTML = renderDiagnosticsHtml(state.parseDiagnostics);
  }

  const draftSelect = document.getElementById('draft-select') as HTMLSelectElement | null;
  if (draftSelect) {
    const activeOpt = draftSelect.querySelector(`option[value="${CSS.escape(state.doc.id)}"]`);
    if (activeOpt) {
      activeOpt.textContent = state.doc.title || 'Untitled Math Sheet';
    }
  }
}

function getLintSummary(warnings: LintWarning[]): { cls: string; label: string } {
  const errors = warnings.filter((w) => w.severity === 'error').length;
  const warns = warnings.filter((w) => w.severity === 'warning').length;
  const infos = warnings.filter((w) => w.severity === 'info').length;
  if (errors > 0) return { cls: 'has-errors', label: `${errors} error${errors > 1 ? 's' : ''} · ${warnings.length} lint${warnings.length > 1 ? 's' : ''}` };
  if (warns > 0) return { cls: 'has-warnings', label: `${warns} warning${warns > 1 ? 's' : ''} · ${warnings.length} total` };
  if (infos > 0) return { cls: '', label: `${infos} tip${infos > 1 ? 's' : ''}` };
  return { cls: 'is-clean', label: 'Notation clean' };
}

function renderDiagnosticsHtml(diags: ParseDiagnostic[]): string {
  if (!diags.length) return '';
  return diags
    .map(
      (d) => `<div class="diag-item ${d.severity}">${escapeHtml(d.message)}</div>`
    )
    .join('');
}

function renderLintItemsHtml(warnings: LintWarning[]): string {
  if (!warnings.length) {
    return `
      <div class="lint-empty">
        <strong>Clean notation</strong>
        <p style="margin:6px 0 0;font-size:12px;">No formatting or notation lints triggered for the current preset.</p>
      </div>
    `;
  }
  return warnings
    .map(
      (w) => `
      <div class="lint-card severity-${w.severity}">
        <div class="lint-card-head">
          <span class="lint-rule-tag">${escapeHtml(w.rule)}</span>
          <span class="lint-sev-label">${escapeHtml(w.severity)}</span>
        </div>
        <p class="lint-message">${escapeHtml(w.message)}</p>
        ${w.snippet ? `<div class="lint-snippet">${escapeHtml(w.snippet)}</div>` : ''}
        ${
          w.fix
            ? `<div><button type="button" class="btn btn-xs btn-primary" data-fix-id="${escapeHtml(w.id)}">Apply fix: ${escapeHtml(w.fix.label)}</button></div>`
            : ''
        }
      </div>
    `
    )
    .join('');
}

function renderHeaderHtml(): string {
  return `
    <header class="studio-header">
      <div class="brand-group">
        <div class="brand-mark" aria-hidden="true">∫</div>
        <div class="brand-text">
          <h1 class="brand-title">NotebookMath</h1>
          <span class="brand-subtitle">Human-Style Math Formatter &amp; Study-Sheet Studio</span>
        </div>
      </div>

      <nav class="nav-tabs" aria-label="Main navigation">
        <button type="button" class="nav-tab ${state.view === 'studio' ? 'is-active' : ''}" data-view="studio" id="nav-studio">Studio</button>
        <button type="button" class="nav-tab ${state.view === 'examples' ? 'is-active' : ''}" data-view="examples" id="nav-examples">Examples${state.examples.length ? ` (${state.examples.length})` : ''}</button>
        <button type="button" class="nav-tab ${state.view === 'prompts' ? 'is-active' : ''}" data-view="prompts" id="nav-prompts">Prompt Packs</button>
      </nav>

      <div class="header-actions">
        <button type="button" class="btn btn-sm" id="btn-export-modal">Export</button>
        <button type="button" class="btn btn-sm btn-primary" id="btn-print-sheet">Print / PDF</button>
      </div>
    </header>
  `;
}

function renderStructuredEditorHtml(): string {
  const d = state.doc;
  return `
    <div class="field-row-2">
      <div class="field-group">
        <label class="field-label" for="edit-title">Sheet Title</label>
        <input id="edit-title" class="text-input" type="text" value="${escapeHtml(d.title)}" placeholder="Definite Integral Example" />
      </div>
      <div class="field-group">
        <label class="field-label" for="edit-units">Units <span class="field-hint">optional</span></label>
        <input id="edit-units" class="text-input" type="text" value="${escapeHtml(d.units ?? '')}" placeholder="m, s, J…" />
      </div>
    </div>

    <div class="field-group">
      <label class="field-label" for="edit-problem">Problem <span class="field-hint">LaTeX or mixed text with $…$</span></label>
      <textarea id="edit-problem" class="text-area-sm mono" rows="2" placeholder="\\int_0^1 x^2 \\, dx">${escapeHtml(d.problem)}</textarea>
    </div>

    <div class="field-group">
      <div class="field-label">
        <span>Given</span>
        <button type="button" class="btn btn-xs" id="btn-add-given">+ Add item</button>
      </div>
      <div class="list-stack" id="given-list-editor">
        ${
          d.given.length
            ? d.given
                .map(
                  (g, i) => `
                <div class="list-row">
                  <input class="text-input" type="text" data-given-idx="${i}" value="${escapeHtml(g)}" placeholder="Lower limit: $0$" />
                  <button type="button" class="icon-btn danger" data-remove-given="${i}" aria-label="Remove given item">×</button>
                </div>`
                )
                .join('')
            : `<span class="field-hint">No Given items yet — recommended for Board Exam sheets.</span>`
        }
      </div>
    </div>

    <div class="field-group">
      <label class="field-label" for="edit-domain">Domain / Conditions <span class="field-hint">optional, LaTeX</span></label>
      <input id="edit-domain" class="text-input mono" type="text" value="${escapeHtml(d.domain ?? '')}" placeholder="x > 0" />
    </div>

    <div class="field-group">
      <div class="field-label">
        <span>Formulas Used</span>
        <button type="button" class="btn btn-xs" id="btn-add-formula">+ Add formula</button>
      </div>
      <div class="list-stack" id="formula-list-editor">
        ${
          d.formulas.length
            ? d.formulas
                .map(
                  (f, i) => `
                <div class="list-row">
                  <input class="text-input mono" type="text" data-formula-idx="${i}" value="${escapeHtml(f)}" placeholder="\\int x^n \\, dx = \\frac{x^{n+1}}{n+1} + C" />
                  <button type="button" class="icon-btn danger" data-remove-formula="${i}" aria-label="Remove formula">×</button>
                </div>`
                )
                .join('')
            : `<span class="field-hint">State governing formulas before substitution.</span>`
        }
      </div>
    </div>

    <div class="field-group">
      <div class="field-label">
        <span>Aligned Derivation Steps</span>
        <button type="button" class="btn btn-xs" id="btn-add-step">+ Add step</button>
      </div>
      <div class="list-stack" id="steps-list-editor">
        ${
          d.steps.length
            ? d.steps
                .map(
                  (s, i) => `
                <div class="step-card-full">
                  <div class="step-card-top">
                    <span class="step-index-badge">${i + 1}</span>
                    <input class="text-input mono" type="text" data-step-lhs="${i}" value="${escapeHtml(s.lhs)}" placeholder="LHS (e.g. I)" />
                    <select class="align-select" data-step-align="${i}" aria-label="Alignment operator">
                      ${ALIGN_OPTIONS.map(
                        (op) => `<option value="${op}" ${s.align === op ? 'selected' : ''}>${op || '—'}</option>`
                      ).join('')}
                    </select>
                    <input class="text-input mono" type="text" data-step-rhs="${i}" value="${escapeHtml(s.rhs)}" placeholder="RHS LaTeX" />
                    <button type="button" class="icon-btn danger" data-remove-step="${i}" aria-label="Remove step">×</button>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;padding-left:28px;">
                    <input class="text-input" style="font-size:12px;padding:5px 8px;" type="text" data-step-note="${i}" value="${escapeHtml(s.note)}" placeholder="Short justification note (e.g. Apply power rule)" />
                  </div>
                </div>`
                )
                .join('')
            : `<span class="field-hint">No steps yet — click "+ Add step" to build an aligned derivation.</span>`
        }
      </div>
    </div>

    <div class="field-group">
      <label class="field-label" for="edit-answer">Final Answer <span class="field-hint">automatically boxed on sheet</span></label>
      <input id="edit-answer" class="text-input mono" type="text" value="${escapeHtml(d.answer)}" placeholder="\\frac{1}{3}" />
    </div>
  `;
}

function renderStudioViewHtml(): string {
  const { cls, label } = getLintSummary(state.warnings);
  const fixableCount = state.warnings.filter(
    (w) =>
      w.fix &&
      w.rule !== 'missing-given' &&
      w.rule !== 'missing-formula' &&
      w.rule !== 'unboxed-answer'
  ).length;

  return `
    <div class="studio-toolbar no-print">
      <div class="toolbar-group">
        <span class="toolbar-label">Preset</span>
        <div class="segmented" role="group" aria-label="Notebook preset">
          <button type="button" class="${state.doc.preset === 'board' ? 'is-active' : ''}" data-preset="board" id="preset-board">Board Exam</button>
          <button type="button" class="${state.doc.preset === 'lecture' ? 'is-active' : ''}" data-preset="lecture" id="preset-lecture">University Lecture</button>
          <button type="button" class="${state.doc.preset === 'scratchpad' ? 'is-active' : ''}" data-preset="scratchpad" id="preset-scratchpad">Scratchpad</button>
        </div>
      </div>

      <div class="toolbar-group">
        <span class="toolbar-label">Paper</span>
        <div class="segmented" role="group" aria-label="Paper size">
          <button type="button" class="${state.paperSize === 'A4' ? 'is-active' : ''}" data-paper="A4" id="paper-a4">A4</button>
          <button type="button" class="${state.paperSize === 'Letter' ? 'is-active' : ''}" data-paper="Letter" id="paper-letter">Letter</button>
        </div>

        <button type="button" class="btn btn-sm ${state.hideAnswer ? 'is-toggled' : ''}" id="toggle-hide-answer">
          ${state.hideAnswer ? 'Answer Hidden' : 'Hide Answer'}
        </button>
        <button type="button" class="btn btn-sm ${state.hideSteps ? 'is-toggled' : ''}" id="toggle-hide-steps">
          ${state.hideSteps ? 'Steps Hidden' : 'Hide Steps'}
        </button>

        <button type="button" class="lint-pill-btn ${cls}" id="lint-pill-btn" aria-expanded="${state.lintOpen}">
          <span class="lint-dot"></span>
          <span>${escapeHtml(label)}</span>
        </button>
      </div>
    </div>

    <div class="mobile-pane-switch no-print">
      <div class="segmented">
        <button type="button" class="${state.mobilePane === 'editor' ? 'is-active' : ''}" data-mobile-pane="editor">Editor</button>
        <button type="button" class="${state.mobilePane === 'preview' ? 'is-active' : ''}" data-mobile-pane="preview">Sheet Preview</button>
      </div>
    </div>

    <div class="studio-grid ${state.lintOpen ? 'has-lint-drawer' : ''}" data-mobile-pane="${state.mobilePane}">
      <section class="editor-pane no-print" aria-label="Sheet Editor">
        <div class="editor-subbar">
          <div class="segmented" role="group" aria-label="Editor input mode">
            <button type="button" class="${state.editorMode === 'paste' ? 'is-active' : ''}" data-editor-mode="paste" id="mode-paste">Smart Paste</button>
            <button type="button" class="${state.editorMode === 'structured' ? 'is-active' : ''}" data-editor-mode="structured" id="mode-structured">Structured Form</button>
          </div>

          <div class="draft-bar">
            <select id="draft-select" class="draft-select" aria-label="Saved local drafts">
              ${state.drafts
                .map(
                  (d) =>
                    `<option value="${escapeHtml(d.id)}" ${d.id === state.doc.id ? 'selected' : ''}>${escapeHtml(d.title || 'Untitled Math Sheet')}</option>`
                )
                .join('')}
            </select>
            <button type="button" class="btn btn-xs" id="btn-new-draft" title="New blank sheet">New</button>
            <button type="button" class="btn btn-xs" id="btn-delete-draft" title="Delete current draft">Delete</button>
          </div>
        </div>

        <div class="editor-scroll">
          ${
            state.editorMode === 'paste'
              ? `
                <div class="sample-strip">
                  <span class="sample-strip-label">Try messy LLM output:</span>
                  ${MESSY_LLM_SAMPLES.map(
                    (s, i) => `<button type="button" class="btn btn-xs" data-sample-idx="${i}" title="${escapeHtml(s.description)}">${escapeHtml(s.label)}</button>`
                  ).join('')}
                </div>

                <label for="raw-math-input" class="sr-only">Paste raw LLM output, Markdown, LaTeX, or NotebookMath JSON</label>
                <textarea
                  id="raw-math-input"
                  class="raw-textarea"
                  spellcheck="false"
                  placeholder="Paste rough LLM output, Markdown with $ / $$ / \\( / \\[, or NotebookMath JSON..."
                >${escapeHtml(state.rawText)}</textarea>

                <div class="diag-list" id="parse-diag-list">
                  ${renderDiagnosticsHtml(state.parseDiagnostics)}
                </div>

                <div style="font-size:12px;color:var(--ink-muted);line-height:1.5;">
                  <strong>Supported labels:</strong> <code>Title:</code>, <code>Problem:</code>, <code>Given:</code>, <code>Domain:</code>, <code>Formula:</code>, <code>Steps:</code> (use <code>// note</code> for justification), <code>Answer:</code>, <code>Units:</code> — or paste raw JSON / <code>\\begin{align*}</code> blocks.
                </div>
              `
              : renderStructuredEditorHtml()
          }
        </div>

        <div class="editor-footer-note">
          <span>Saved locally in browser · 0 server calls</span>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-xs" id="btn-quick-latex">Copy LaTeX</button>
            <button type="button" class="btn btn-xs" id="btn-quick-md">Copy MD</button>
          </div>
        </div>
      </section>

      <main class="preview-pane" aria-label="Notebook Sheet Preview">
        <div class="preview-status-bar no-print">
          <span>Live Sheet Preview · ${state.paperSize} Proportion</span>
          <span>Auto-aligned derivations rendered with KaTeX</span>
        </div>
        <div class="paper-frame ${state.paperSize === 'Letter' ? 'paper-letter' : ''}" id="sheet-preview-frame">
          ${renderSheetHtml(state.doc, {
            hideAnswer: state.hideAnswer,
            hideSteps: state.hideSteps,
            revealAnswerOverride: state.revealAnswerOverride,
            revealStepsOverride: state.revealStepsOverride,
            paperSize: state.paperSize,
          })}
        </div>
      </main>

      ${
        state.lintOpen
          ? `
          <aside class="lint-drawer no-print" aria-label="Notation Linter">
            <div class="lint-drawer-header">
              <h2 class="lint-drawer-title">Notation Lints (${state.warnings.length})</h2>
              <div style="display:flex;align-items:center;gap:6px;">
                ${
                  fixableCount > 0
                    ? `<button type="button" class="btn btn-xs btn-primary" id="btn-fix-all-safe">Fix All (${fixableCount})</button>`
                    : ''
                }
                <button type="button" class="icon-btn" id="btn-close-lint" aria-label="Close lint drawer">✕</button>
              </div>
            </div>
            <div class="lint-drawer-body" id="lint-drawer-body">
              ${renderLintItemsHtml(state.warnings)}
            </div>
            <div class="lint-disclaimer-box">
              Style &amp; notation lints flag presentation ambiguities (<code>/</code>, missing <code>dx</code>, limits, domains). They never guarantee mathematical correctness.
            </div>
          </aside>
        `
          : ''
      }
    </div>
  `;
}

function renderExamplesViewHtml(): string {
  const subjects = ['All', ...Array.from(new Set(state.examples.map((e) => e.subject)))];
  const q = state.exampleSearch.trim().toLowerCase();

  const filtered = state.examples.filter((ex) => {
    const matchSub = state.exampleSubject === 'All' || ex.subject === state.exampleSubject;
    const matchQ =
      !q ||
      ex.title.toLowerCase().includes(q) ||
      ex.subject.toLowerCase().includes(q) ||
      ex.summary.toLowerCase().includes(q);
    return matchSub && matchQ;
  });

  return `
    <main class="page-container">
      <div class="page-hero">
        <div>
          <h2 class="page-title">Worked Example Library</h2>
          <p class="page-subtitle">
            Static, zero-cost study sheets curated across calculus, algebra, physics, probability, and linear algebra. Open any sheet in Studio to tweak, self-test, or print cleanly to A4/Letter.
          </p>
        </div>
        <button type="button" class="btn btn-sm ${state.hideAnswer ? 'is-toggled' : ''}" id="examples-toggle-answers">
          ${state.hideAnswer ? 'Answers Hidden (Self-Test)' : 'Hide Answers in Cards'}
        </button>
      </div>

      <div class="filter-bar">
        <div class="chip-row" role="group" aria-label="Filter by subject">
          ${subjects
            .map(
              (sub) =>
                `<button type="button" class="filter-chip ${state.exampleSubject === sub ? 'is-active' : ''}" data-subject="${escapeHtml(sub)}">${escapeHtml(sub)}</button>`
            )
            .join('')}
        </div>
        <input
          type="search"
          id="example-search-input"
          class="search-input"
          value="${escapeHtml(state.exampleSearch)}"
          placeholder="Search worked examples..."
          aria-label="Search worked examples"
        />
      </div>

      <div class="examples-grid">
        ${
          filtered.length
            ? filtered
                .map((ex) => {
                  const full = state.exampleDocs[ex.id];
                  const mathHtml = full ? renderProblemSmart(full.problem, false) : '';
                  const ansHtml =
                    full && !state.hideAnswer
                      ? `${renderMathHtml(full.answer, false)}${full.units ? ` <span>${escapeHtml(full.units)}</span>` : ''}`
                      : '<span style="color:var(--ink-muted);font-size:12px;">Hidden for self-test</span>';
                  return `
                  <article class="example-card">
                    <div class="example-meta">
                      <span class="example-subject">${escapeHtml(ex.subject)}</span>
                      <span>${escapeHtml(ex.difficulty)} · ${escapeHtml(ex.preset)}</span>
                    </div>
                    <h3 class="example-title">${escapeHtml(ex.title)}</h3>
                    <p class="example-summary">${escapeHtml(ex.summary)}</p>
                    <div class="example-math-preview"><div>${mathHtml || escapeHtml(ex.title)}</div></div>
                    <div class="example-card-footer">
                      <span style="font-size:12px;color:var(--ink-secondary);display:flex;align-items:center;gap:6px;overflow:hidden;">
                        <strong>Ans:</strong> ${ansHtml}
                      </span>
                      <button type="button" class="btn btn-sm btn-primary" data-open-example="${escapeHtml(ex.id)}">Open in Studio</button>
                    </div>
                  </article>`;
                })
                .join('')
            : `<p style="color:var(--ink-secondary);grid-column:1/-1;">No worked examples match your filter.</p>`
        }
      </div>
    </main>
  `;
}

function renderPromptsViewHtml(): string {
  return `
    <main class="page-container">
      <div class="page-hero">
        <div>
          <h2 class="page-title">Notebook-Strict Prompt Packs</h2>
          <p class="page-subtitle">
            Copy one of these prompts into any LLM (your own subscription or local model), then paste the output straight back into NotebookMath Studio to lint, align, and print at $0 server cost.
          </p>
        </div>
      </div>

      <div class="prompts-grid">
        ${PROMPT_PACKS.map(
          (pack) => `
          <article class="prompt-card">
            <div>
              <span class="toolbar-label">${escapeHtml(pack.id)} preset</span>
              <h2>${escapeHtml(pack.name)}</h2>
            </div>
            <p>${escapeHtml(pack.tagline)}</p>
            <p style="font-size:12px;color:var(--ink-muted);"><strong>Best for:</strong> ${escapeHtml(pack.bestFor)}</p>
            <pre class="prompt-pre">${escapeHtml(pack.prompt)}</pre>
            <div style="display:flex;gap:8px;justify-content:flex-end;">
              <button type="button" class="btn btn-sm" data-switch-preset-studio="${pack.id}">Switch Studio to ${pack.id}</button>
              <button type="button" class="btn btn-sm btn-primary" data-copy-prompt="${pack.id}">Copy Prompt</button>
            </div>
          </article>`
        ).join('')}
      </div>

      <section class="architecture-callout">
        <div>
          <h3>Zero-Backend BYO-LLM Architecture (ADR-002)</h3>
          <p>
            NotebookMath intentionally avoids maintainer-funded AI proxies or required accounts. Your math problems, drafts, and notes stay strictly in <code>localStorage</code> inside your browser and deploy as static assets on Cloudflare Pages Free Tier. Use these copy-paste prompts with your preferred LLM, then bring the result back here for notebook-grade formatting and lint checks.
          </p>
        </div>
        <button type="button" class="btn" id="prompts-go-studio">Back to Studio</button>
      </section>
    </main>
  `;
}

function renderApp(): void {
  applyPageSizeStyle();
  const bodyHtml =
    state.view === 'studio'
      ? renderStudioViewHtml()
      : state.view === 'examples'
        ? renderExamplesViewHtml()
        : renderPromptsViewHtml();

  appEl.innerHTML = `
    <div class="app-shell">
      ${renderHeaderHtml()}
      ${bodyHtml}
    </div>
    ${
      state.exportModalOpen
        ? renderExportModalHtml(state.doc, state.exportTab, state.standaloneLatex)
        : ''
    }
  `;

  bindEvents();
}

function bindPreviewRevealActions(container: Element): void {
  container.querySelector('[data-action="reveal-answer"]')?.addEventListener('click', () => {
    state.hideAnswer = false;
    state.revealAnswerOverride = false;
    persistState();
    renderApp();
  });
  container.querySelector('[data-action="reveal-steps"]')?.addEventListener('click', () => {
    state.hideSteps = false;
    state.revealStepsOverride = false;
    persistState();
    renderApp();
  });
}

function bindLintFixActions(container: Element): void {
  container.querySelectorAll<HTMLButtonElement>('[data-fix-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fixId = btn.dataset.fixId;
      const warn = state.warnings.find((w) => w.id === fixId);
      if (!warn?.fix) return;
      state.doc = warn.fix.apply(state.doc);
      state.rawText = docToRawText(state.doc);
      persistState();
      showToast(`Applied fix: ${warn.fix.label}`);
      renderApp();
    });
  });
}

function bindEvents(): void {
  // Navigation
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view as ViewId;
      renderApp();
    });
  });

  // Global Print & Export
  document.getElementById('btn-print-sheet')?.addEventListener('click', () => {
    if (state.view !== 'studio') {
      state.view = 'studio';
      renderApp();
    }
    window.setTimeout(() => window.print(), 60);
  });

  document.getElementById('btn-export-modal')?.addEventListener('click', () => {
    state.exportModalOpen = true;
    renderApp();
  });

  // Studio controls
  if (state.view === 'studio') {
    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.doc = { ...state.doc, preset: btn.dataset.preset as PresetId };
        persistState();
        renderApp();
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-paper]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.paperSize = btn.dataset.paper as PaperSize;
        persistState();
        renderApp();
      });
    });

    document.getElementById('toggle-hide-answer')?.addEventListener('click', () => {
      state.hideAnswer = !state.hideAnswer;
      state.revealAnswerOverride = false;
      persistState();
      renderApp();
    });

    document.getElementById('toggle-hide-steps')?.addEventListener('click', () => {
      state.hideSteps = !state.hideSteps;
      state.revealStepsOverride = false;
      persistState();
      renderApp();
    });

    document.getElementById('lint-pill-btn')?.addEventListener('click', () => {
      state.lintOpen = !state.lintOpen;
      renderApp();
    });

    document.getElementById('btn-close-lint')?.addEventListener('click', () => {
      state.lintOpen = false;
      renderApp();
    });

    document.getElementById('btn-fix-all-safe')?.addEventListener('click', () => {
      // Apply safe automated fixes iteratively (up to 25 passes to settle all safe rules)
      let applied = 0;
      for (let pass = 0; pass < 25; pass++) {
        const current = lintDocument(state.doc);
        const fixable = current.find(
          (w) =>
            w.fix &&
            w.rule !== 'missing-given' &&
            w.rule !== 'missing-formula' &&
            w.rule !== 'unboxed-answer'
        );
        if (!fixable?.fix) break;
        state.doc = fixable.fix.apply(state.doc);
        applied++;
      }
      state.rawText = docToRawText(state.doc);
      persistState();
      showToast(applied > 0 ? `Applied ${applied} automatic notation fix${applied > 1 ? 'es' : ''}` : 'No automatic fixes remaining');
      renderApp();
    });

    document.querySelectorAll<HTMLButtonElement>('[data-mobile-pane]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mobilePane = btn.dataset.mobilePane as MobilePane;
        renderApp();
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-editor-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.editorMode as EditorMode;
        if (nextMode === 'paste' && state.editorMode === 'structured') {
          state.rawText = docToRawText(state.doc);
        }
        state.editorMode = nextMode;
        renderApp();
      });
    });

    // Draft management
    document.getElementById('draft-select')?.addEventListener('change', (e) => {
      const id = (e.target as HTMLSelectElement).value;
      const found = state.drafts.find((d) => d.id === id);
      if (!found) return;
      state.doc = { ...found };
      state.rawText = docToRawText(found);
      state.parseDiagnostics = [];
      state.revealAnswerOverride = false;
      state.revealStepsOverride = false;
      persistState();
      renderApp();
    });

    document.getElementById('btn-new-draft')?.addEventListener('click', () => {
      const blank = createEmptyDocument(state.doc.preset);
      state.doc = blank;
      state.rawText = '';
      state.parseDiagnostics = [];
      state.editorMode = 'paste';
      state.revealAnswerOverride = false;
      state.revealStepsOverride = false;
      persistState();
      renderApp();
      showToast('Created blank sheet');
    });

    document.getElementById('btn-delete-draft')?.addEventListener('click', () => {
      if (state.drafts.length <= 1) {
        const blank = createEmptyDocument(state.doc.preset);
        state.drafts = deleteDraft(state.doc.id);
        state.doc = blank;
        state.rawText = '';
        persistState();
        renderApp();
        showToast('Draft cleared');
        return;
      }
      state.drafts = deleteDraft(state.doc.id);
      const next = state.drafts[0];
      state.doc = next;
      state.rawText = docToRawText(next);
      persistState();
      renderApp();
      showToast('Draft deleted');
    });

    // Quick copy buttons
    document.getElementById('btn-quick-latex')?.addEventListener('click', () => {
      void copyText(exportToLatex(state.doc, false), 'LaTeX');
    });
    document.getElementById('btn-quick-md')?.addEventListener('click', () => {
      void copyText(exportToMarkdown(state.doc), 'Markdown');
    });

    // Smart Paste input
    const rawInput = document.getElementById('raw-math-input') as HTMLTextAreaElement | null;
    if (rawInput) {
      rawInput.addEventListener('input', () => {
        state.rawText = rawInput.value;
        const parsed = parseDocumentInput(state.rawText, state.doc.preset);
        // Preserve active draft ID and preset when typing in paste box (unless JSON explicitly set preset)
        const preservedId = state.doc.id;
        const nextPreset = parsed.sourceFormat === 'json' ? parsed.document.preset : state.doc.preset;
        state.doc = {
          ...parsed.document,
          id: preservedId,
          preset: nextPreset,
        };
        state.parseDiagnostics = parsed.diagnostics;
        persistState();
        updateLiveRegionsOnly();
      });
    }

    // Sample messy LLM outputs
    document.querySelectorAll<HTMLButtonElement>('[data-sample-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sample = MESSY_LLM_SAMPLES[Number(btn.dataset.sampleIdx)];
        if (!sample) return;
        state.rawText = sample.raw;
        const parsed = parseDocumentInput(sample.raw, state.doc.preset);
        state.doc = { ...parsed.document, id: state.doc.id };
        state.parseDiagnostics = parsed.diagnostics;
        state.lintOpen = true;
        persistState();
        renderApp();
        showToast(`Loaded "${sample.label}" — review lint drawer`);
      });
    });

    // Structured Form listeners
    document.getElementById('edit-title')?.addEventListener('input', (e) => {
      state.doc.title = (e.target as HTMLInputElement).value;
      persistState();
      updateLiveRegionsOnly();
    });
    document.getElementById('edit-units')?.addEventListener('input', (e) => {
      const val = (e.target as HTMLInputElement).value.trim();
      state.doc.units = val || null;
      persistState();
      updateLiveRegionsOnly();
    });
    document.getElementById('edit-problem')?.addEventListener('input', (e) => {
      state.doc.problem = (e.target as HTMLTextAreaElement).value;
      persistState();
      updateLiveRegionsOnly();
    });
    document.getElementById('edit-domain')?.addEventListener('input', (e) => {
      const val = (e.target as HTMLInputElement).value.trim();
      state.doc.domain = val || null;
      persistState();
      updateLiveRegionsOnly();
    });
    document.getElementById('edit-answer')?.addEventListener('input', (e) => {
      state.doc.answer = (e.target as HTMLInputElement).value;
      persistState();
      updateLiveRegionsOnly();
    });

    // Given items
    document.getElementById('btn-add-given')?.addEventListener('click', () => {
      state.doc.given = [...state.doc.given, ''];
      persistState();
      renderApp();
    });
    document.querySelectorAll<HTMLInputElement>('[data-given-idx]').forEach((input) => {
      input.addEventListener('input', () => {
        state.doc.given[Number(input.dataset.givenIdx)] = input.value;
        persistState();
        updateLiveRegionsOnly();
      });
    });
    document.querySelectorAll<HTMLButtonElement>('[data-remove-given]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeGiven);
        state.doc.given = state.doc.given.filter((_, i) => i !== idx);
        persistState();
        renderApp();
      });
    });

    // Formula items
    document.getElementById('btn-add-formula')?.addEventListener('click', () => {
      state.doc.formulas = [...state.doc.formulas, ''];
      persistState();
      renderApp();
    });
    document.querySelectorAll<HTMLInputElement>('[data-formula-idx]').forEach((input) => {
      input.addEventListener('input', () => {
        state.doc.formulas[Number(input.dataset.formulaIdx)] = input.value;
        persistState();
        updateLiveRegionsOnly();
      });
    });
    document.querySelectorAll<HTMLButtonElement>('[data-remove-formula]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeFormula);
        state.doc.formulas = state.doc.formulas.filter((_, i) => i !== idx);
        persistState();
        renderApp();
      });
    });

    // Step items
    document.getElementById('btn-add-step')?.addEventListener('click', () => {
      state.doc.steps = [...state.doc.steps, { align: '=', lhs: '', rhs: '', note: '' }];
      persistState();
      renderApp();
    });
    document.querySelectorAll<HTMLInputElement>('[data-step-lhs]').forEach((input) => {
      input.addEventListener('input', () => {
        state.doc.steps[Number(input.dataset.stepLhs)].lhs = input.value;
        persistState();
        updateLiveRegionsOnly();
      });
    });
    document.querySelectorAll<HTMLSelectElement>('[data-step-align]').forEach((sel) => {
      sel.addEventListener('change', () => {
        state.doc.steps[Number(sel.dataset.stepAlign)].align = sel.value as AlignmentOperator;
        persistState();
        updateLiveRegionsOnly();
      });
    });
    document.querySelectorAll<HTMLInputElement>('[data-step-rhs]').forEach((input) => {
      input.addEventListener('input', () => {
        state.doc.steps[Number(input.dataset.stepRhs)].rhs = input.value;
        persistState();
        updateLiveRegionsOnly();
      });
    });
    document.querySelectorAll<HTMLInputElement>('[data-step-note]').forEach((input) => {
      input.addEventListener('input', () => {
        state.doc.steps[Number(input.dataset.stepNote)].note = input.value;
        persistState();
        updateLiveRegionsOnly();
      });
    });
    document.querySelectorAll<HTMLButtonElement>('[data-remove-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeStep);
        state.doc.steps = state.doc.steps.filter((_, i) => i !== idx);
        persistState();
        renderApp();
      });
    });

    const previewContainer = document.getElementById('sheet-preview-frame');
    if (previewContainer) bindPreviewRevealActions(previewContainer);
    const lintBody = document.getElementById('lint-drawer-body');
    if (lintBody) bindLintFixActions(lintBody);
  }

  // Worked Examples view controls
  if (state.view === 'examples') {
    document.getElementById('examples-toggle-answers')?.addEventListener('click', () => {
      state.hideAnswer = !state.hideAnswer;
      persistState();
      renderApp();
    });

    document.querySelectorAll<HTMLButtonElement>('[data-subject]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.exampleSubject = btn.dataset.subject || 'All';
        renderApp();
      });
    });

    const searchInput = document.getElementById('example-search-input') as HTMLInputElement | null;
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        state.exampleSearch = searchInput.value;
        const pos = searchInput.selectionStart;
        renderApp();
        const nextInput = document.getElementById('example-search-input') as HTMLInputElement | null;
        if (nextInput) {
          nextInput.focus();
          if (pos !== null) nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    document.querySelectorAll<HTMLButtonElement>('[data-open-example]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.openExample!;
        const exDoc = state.exampleDocs[id];
        if (!exDoc) return;
        state.doc = { ...exDoc, id: `ex-${exDoc.id}` };
        state.rawText = docToRawText(state.doc);
        state.parseDiagnostics = [];
        state.view = 'studio';
        state.mobilePane = 'preview';
        state.revealAnswerOverride = false;
        state.revealStepsOverride = false;
        persistState();
        renderApp();
        showToast(`Opened "${exDoc.title}"`);
      });
    });
  }

  // Prompt Packs view controls
  if (state.view === 'prompts') {
    document.querySelectorAll<HTMLButtonElement>('[data-copy-prompt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pack = PROMPT_PACKS.find((p) => p.id === btn.dataset.copyPrompt);
        if (pack) void copyText(pack.prompt, pack.name);
      });
    });
    document.querySelectorAll<HTMLButtonElement>('[data-switch-preset-studio]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.doc = { ...state.doc, preset: btn.dataset.switchPresetStudio as PresetId };
        state.view = 'studio';
        persistState();
        renderApp();
      });
    });
    document.getElementById('prompts-go-studio')?.addEventListener('click', () => {
      state.view = 'studio';
      renderApp();
    });
  }

  // Export Modal controls
  if (state.exportModalOpen) {
    const closeModal = () => {
      state.exportModalOpen = false;
      renderApp();
    };
    document.getElementById('export-modal-close')?.addEventListener('click', closeModal);
    document.getElementById('export-modal-done')?.addEventListener('click', closeModal);
    document.getElementById('export-modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeModal();
    });

    document.querySelectorAll<HTMLButtonElement>('[data-export-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.exportTab = btn.dataset.exportTab as ExportTab;
        renderApp();
      });
    });

    document.getElementById('toggle-standalone-latex')?.addEventListener('change', (e) => {
      state.standaloneLatex = (e.target as HTMLInputElement).checked;
      renderApp();
    });

    document.getElementById('export-copy-btn')?.addEventListener('click', () => {
      if (state.exportTab === 'latex') {
        void copyText(exportToLatex(state.doc, state.standaloneLatex), 'LaTeX');
      } else if (state.exportTab === 'markdown') {
        void copyText(exportToMarkdown(state.doc), 'Markdown');
      } else if (state.exportTab === 'json') {
        void copyText(exportToJson(state.doc), 'JSON backup');
      } else {
        const url = `${window.location.origin}${window.location.pathname}${encodeDocumentToHash(state.doc)}`;
        void copyText(url, 'Shareable link');
      }
    });

    const slug = (state.doc.title || 'notebookmath-sheet')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'sheet';

    document.getElementById('export-download-json')?.addEventListener('click', () => {
      triggerFileDownload(`${slug}.json`, exportToJson(state.doc), 'application/json');
    });
    document.getElementById('export-download-tex')?.addEventListener('click', () => {
      triggerFileDownload(`${slug}.tex`, exportToLatex(state.doc, state.standaloneLatex), 'application/x-tex');
    });
    document.getElementById('export-download-md')?.addEventListener('click', () => {
      triggerFileDownload(`${slug}.md`, exportToMarkdown(state.doc), 'text/markdown');
    });

    document.getElementById('export-import-json-input')?.addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      if (file.size > 1_048_576) {
        showToast('JSON file exceeds 1 MB limit');
        return;
      }
      try {
        const text = await file.text();
        const parsed = parseDocumentInput(text, state.doc.preset);
        if (parsed.sourceFormat !== 'json') {
          showToast('File is not valid NotebookMath JSON');
          return;
        }
        state.doc = parsed.document;
        state.rawText = docToRawText(parsed.document);
        state.exportModalOpen = false;
        state.view = 'studio';
        persistState();
        renderApp();
        showToast(`Imported "${parsed.document.title}"`);
      } catch {
        showToast('Could not read JSON file');
      }
    });
  }
}

// Keyboard accessibility: close export modal with Escape
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.exportModalOpen) {
    state.exportModalOpen = false;
    renderApp();
  }
});

// Initial boot
renderApp();
void loadExamplesCatalog();
