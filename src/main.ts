import 'katex/dist/katex.min.css';
import './styles/app.css';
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
  encodeDocumentToHash,
  exportToJson,
  exportToLatex,
  exportToMarkdown,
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
  attachDialogLightDismissFallback,
  renderExportDialogHtml,
  triggerFileDownload,
} from './components/exportModal';
import { escapeHtml, renderMathHtml } from './utils/katexRender';
import { MESSY_LLM_SAMPLES, PROMPT_PACKS } from './utils/prompts';
import { MathFieldScene } from './webgl/mathFieldScene';
import {
  animateLintDrawer,
  animateSheetSwap,
  initViewMotion,
  refreshScrollTriggers,
} from './motion/choreography';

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

const PRESET_SHOWCASE: Array<{ id: PresetId; name: string; summary: string; action: string }> = [
  {
    id: 'board',
    name: 'Board Exam',
    summary: 'Formal red margin rule, explicit Given and Formula blocks, numbered derivations, and a double-framed final answer.',
    action: 'Use Board Exam',
  },
  {
    id: 'lecture',
    name: 'University Lecture',
    summary: 'Textbook serif rhythm, centered reference formulas, derivation rail notes, and a quiet QED end mark.',
    action: 'Use Lecture',
  },
  {
    id: 'scratchpad',
    name: 'Compact Scratchpad',
    summary: 'Tight spacing built for rapid problem sets and dense multi-problem review sheets before an exam.',
    action: 'Use Scratchpad',
  },
];

interface AppState {
  view: ViewId;
  editorMode: EditorMode;
  mobilePane: MobilePane;
  lintOpen: boolean;
  motionPaused: boolean;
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
  lintOpen: false,
  motionPaused: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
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
  exportTab: 'latex',
  standaloneLatex: false,
  toastTimer: null,
};

const appEl = document.getElementById('app')!;
const canvasEl = document.getElementById('math-field-canvas') as HTMLCanvasElement | null;
const mathField = canvasEl ? new MathFieldScene(canvasEl, state.doc.preset, state.view) : null;

let pageSizeStyleEl: HTMLStyleElement | null = null;
let hasRenderedOnce = false;

function syncPresetSurface(): void {
  document.body.dataset.preset = state.doc.preset;
  mathField?.setPreset(state.doc.preset);
}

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
  el.setAttribute('role', 'status');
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
    const navEx = document.getElementById('nav-examples');
    if (navEx) navEx.textContent = `Examples (${state.examples.length})`;
    if (state.view === 'examples') renderApp(false);
  } catch {
    // Ignore when running offline without examples
  }
}

function getLintSummary(warnings: LintWarning[]): { cls: string; label: string } {
  const errors = warnings.filter((w) => w.severity === 'error').length;
  const warns = warnings.filter((w) => w.severity === 'warning').length;
  const infos = warnings.filter((w) => w.severity === 'info').length;
  if (errors > 0) {
    return {
      cls: 'has-errors',
      label: `${errors} error${errors > 1 ? 's' : ''} · ${warnings.length} check${warnings.length > 1 ? 's' : ''}`,
    };
  }
  if (warns > 0) {
    return {
      cls: 'has-warnings',
      label: `${warns} warning${warns > 1 ? 's' : ''} · ${warnings.length} total`,
    };
  }
  if (infos > 0) return { cls: '', label: `${infos} tip${infos > 1 ? 's' : ''}` };
  return { cls: 'is-clean', label: 'Notation clean' };
}

function updateLiveRegionsOnly(): void {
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
    lintPill.innerHTML = `<span class="lint-dot" aria-hidden="true"></span><span>${escapeHtml(label)}</span>`;
  }

  const lintDrawerBody = document.getElementById('lint-drawer-body');
  if (lintDrawerBody) {
    lintDrawerBody.innerHTML = renderLintItemsHtml(state.warnings);
    bindLintFixActions(lintDrawerBody);
  }

  const lintTitle = document.getElementById('lint-drawer-title');
  if (lintTitle) lintTitle.textContent = `Notation checks (${state.warnings.length})`;

  const diagList = document.getElementById('parse-diag-list');
  if (diagList) {
    diagList.innerHTML = renderDiagnosticsHtml(state.parseDiagnostics);
  }

  const draftSelect = document.getElementById('draft-select') as HTMLSelectElement | null;
  if (draftSelect) {
    const activeOpt = draftSelect.querySelector(`option[value="${CSS.escape(state.doc.id)}"]`);
    if (activeOpt) activeOpt.textContent = state.doc.title || 'Untitled Math Sheet';
  }

  refreshScrollTriggers();
}

function renderDiagnosticsHtml(diags: ParseDiagnostic[]): string {
  if (!diags.length) return '';
  return diags
    .map((d) => `<div class="diag-item ${d.severity}">${escapeHtml(d.message)}</div>`)
    .join('');
}

function renderLintItemsHtml(warnings: LintWarning[]): string {
  if (!warnings.length) {
    return `
      <div class="lint-empty">
        <strong>Clean notation</strong>
        <p>No formatting checks triggered for this preset.</p>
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

function renderTopNavHtml(): string {
  const paused = state.motionPaused;
  return `
    <header class="top-nav no-print">
      <div class="brand-group">
        <div class="brand-mark" aria-hidden="true">∫</div>
        <div>
          <p class="brand-wordmark">NotebookMath</p>
          <span class="brand-sub">Printable study sheets from pasted math</span>
        </div>
      </div>

      <nav class="nav-tabs" aria-label="Main navigation">
        <button type="button" class="nav-tab ${state.view === 'studio' ? 'is-active' : ''}" data-view="studio" id="nav-studio">Studio</button>
        <button type="button" class="nav-tab ${state.view === 'examples' ? 'is-active' : ''}" data-view="examples" id="nav-examples">Examples${state.examples.length ? ` (${state.examples.length})` : ''}</button>
        <button type="button" class="nav-tab ${state.view === 'prompts' ? 'is-active' : ''}" data-view="prompts" id="nav-prompts">Prompts</button>
      </nav>

      <div class="nav-actions">
        <button type="button" class="motion-toggle-btn" id="btn-toggle-motion" title="${paused ? 'Resume background surface' : 'Pause background surface'}">
          ${
            paused
              ? `<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M3 2l7 4-7 4V2z"/></svg><span class="motion-toggle-text">Play field</span>`
              : `<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="2.5" y="2" width="2.4" height="8" rx="0.6"/><rect x="7.1" y="2" width="2.4" height="8" rx="0.6"/></svg><span class="motion-toggle-text">Pause field</span>`
          }
        </button>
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
      <label class="field-label" for="edit-problem">Problem <span class="field-hint">LaTeX or mixed text</span></label>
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
            : `<span class="field-hint">No Given items yet.</span>`
        }
      </div>
    </div>

    <div class="field-group">
      <label class="field-label" for="edit-domain">Domain / Conditions <span class="field-hint">optional</span></label>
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
            : `<span class="field-hint">Add formulas referenced in the derivation.</span>`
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
                    <input class="text-input mono" type="text" data-step-lhs="${i}" value="${escapeHtml(s.lhs)}" placeholder="LHS" />
                    <select class="align-select" data-step-align="${i}" aria-label="Alignment operator">
                      ${ALIGN_OPTIONS.map(
                        (op) => `<option value="${op}" ${s.align === op ? 'selected' : ''}>${op || '—'}</option>`
                      ).join('')}
                    </select>
                    <input class="text-input mono" type="text" data-step-rhs="${i}" value="${escapeHtml(s.rhs)}" placeholder="RHS LaTeX" />
                    <button type="button" class="icon-btn danger" data-remove-step="${i}" aria-label="Remove step">×</button>
                  </div>
                  <div class="step-note-row">
                    <input class="text-input" type="text" data-step-note="${i}" value="${escapeHtml(s.note)}" placeholder="Short justification note" />
                  </div>
                </div>`
                )
                .join('')
            : `<span class="field-hint">Add a step to build an aligned derivation.</span>`
        }
      </div>
    </div>

    <div class="field-group">
      <label class="field-label" for="edit-answer">Final Answer <span class="field-hint">boxed on sheet</span></label>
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
    <main class="studio-main">
      <section class="stage-hero no-print">
        <div class="stage-hero-copy" data-hero-enter>
          <h1 class="stage-title">Turn messy AI math into printable study sheets</h1>
          <p class="stage-desc">
            Paste rough chat outputs to align every step, flag notation quirks, hide answers for self-tests, and print crisp A4 or Letter sheets straight from your browser.
          </p>
        </div>
        <div class="stage-hero-actions" data-hero-enter>
          <button type="button" class="btn btn-sm" id="hero-try-sample">Load messy sample</button>
          <button type="button" class="btn btn-sm btn-ghost" data-view="examples">Browse 18 examples</button>
        </div>
      </section>

      <section class="workbench-shell" data-hero-enter aria-label="Study sheet workbench">
        <div class="workbench-toolbar no-print">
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
              <span class="lint-dot" aria-hidden="true"></span>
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

        <div class="workbench-grid ${state.lintOpen ? 'has-lint-drawer' : ''}" data-mobile-pane="${state.mobilePane}">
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
                      <span class="sample-strip-label">Samples:</span>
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

                    <div class="editor-syntax-hint">
                      Supported labels: <code>Title:</code> <code>Problem:</code> <code>Given:</code> <code>Domain:</code> <code>Formula:</code> <code>Steps:</code> (with <code>// note</code>) <code>Answer:</code> <code>Units:</code>, plus raw JSON and <code>\\begin{align*}</code>.
                    </div>
                  `
                  : renderStructuredEditorHtml()
              }
            </div>

            <div class="editor-footer-note">
              <span>Stored locally in your browser · No account needed</span>
              <div class="editor-footer-actions">
                <button type="button" class="btn btn-xs" id="btn-quick-latex">Copy LaTeX</button>
                <button type="button" class="btn btn-xs" id="btn-quick-md">Copy MD</button>
              </div>
            </div>
          </section>

          <section class="preview-pane" aria-label="Notebook Sheet Preview">
            <div class="preview-status-bar no-print">
              <span>Print preview · ${state.paperSize} proportion</span>
              <span>KaTeX typeset · light paper locked</span>
            </div>
            <div class="paper-stage-wrap" id="paper-stage-wrap">
              <div class="paper-frame ${state.paperSize === 'Letter' ? 'paper-letter' : ''}" id="sheet-preview-frame">
                ${renderSheetHtml(state.doc, {
                  hideAnswer: state.hideAnswer,
                  hideSteps: state.hideSteps,
                  revealAnswerOverride: state.revealAnswerOverride,
                  revealStepsOverride: state.revealStepsOverride,
                  paperSize: state.paperSize,
                })}
              </div>
            </div>
          </section>

          ${
            state.lintOpen
              ? `
              <aside class="lint-drawer no-print" id="lint-drawer-panel" aria-label="Notation Checks">
                <div class="lint-drawer-header">
                  <h2 class="lint-drawer-title" id="lint-drawer-title">Notation checks (${state.warnings.length})</h2>
                  <div class="lint-drawer-actions">
                    ${
                      fixableCount > 0
                        ? `<button type="button" class="btn btn-xs btn-primary" id="btn-fix-all-safe">Fix All (${fixableCount})</button>`
                        : ''
                    }
                    <button type="button" class="icon-btn" id="btn-close-lint" aria-label="Close notation checks">
                      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                        <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
                      </svg>
                    </button>
                  </div>
                </div>
                <div class="lint-drawer-body" id="lint-drawer-body">
                  ${renderLintItemsHtml(state.warnings)}
                </div>
                <div class="lint-disclaimer-box">
                  Checks catch formatting issues (<code>/</code>, missing <code>dx</code>, limits, domains). They do not verify math correctness.
                </div>
              </aside>
            `
              : ''
          }
        </div>
      </section>

      <div class="studio-below-fold no-print">
        <section aria-labelledby="pipeline-heading">
          <div class="section-heading-row" data-reveal>
            <div>
              <h2 id="pipeline-heading" class="section-heading">From rough chat output to clean paper</h2>
              <p class="section-sub">Everything runs locally in your browser with zero accounts and zero API keys.</p>
            </div>
          </div>
          <div class="pipeline-grid">
            <article class="glass-panel pipeline-card" data-reveal data-sheen>
              <h3>Paste raw math</h3>
              <p>Drop in Markdown with dollar delimiters, LaTeX align blocks, messy LLM replies, or a saved NotebookMath JSON sheet.</p>
            </article>
            <article class="glass-panel pipeline-card" data-reveal data-sheen>
              <h3>Align and fix notation</h3>
              <p>Automatically separates LHS, operator, RHS, and step notes while flagging inline slashes, bare trig names, and missing differentials.</p>
            </article>
            <article class="glass-panel pipeline-card" data-reveal data-sheen>
              <h3>Study, hide, and print</h3>
              <p>Mask answers or steps for active recall, export to LaTeX or Obsidian Markdown, share via URL hash, or print crisp A4 and Letter sheets.</p>
            </article>
          </div>
        </section>

        <section aria-labelledby="presets-heading">
          <div class="section-heading-row" data-reveal>
            <div>
              <h2 id="presets-heading" class="section-heading">Three print layouts, three harmonic fields</h2>
              <p class="section-sub">Switching a preset reshapes both the paper typography and the drafting manifold behind it.</p>
            </div>
          </div>
          <div class="preset-showcase-grid">
            ${PRESET_SHOWCASE.map(
              (p) => `
              <article class="glass-panel preset-showcase-card ${state.doc.preset === p.id ? 'is-current' : ''}" data-reveal data-sheen>
                <div class="preset-swatch ${p.id}" aria-hidden="true"></div>
                <h3>${escapeHtml(p.name)}</h3>
                <p>${escapeHtml(p.summary)}</p>
                <div>
                  <button type="button" class="btn btn-sm ${state.doc.preset === p.id ? 'btn-primary' : ''}" data-showcase-preset="${p.id}">
                    ${state.doc.preset === p.id ? 'Active layout' : escapeHtml(p.action)}
                  </button>
                </div>
              </article>`
            ).join('')}
          </div>
        </section>
      </div>
    </main>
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
      <div class="page-hero" data-hero-enter>
        <div>
          <h1 class="page-title">Worked Example Library</h1>
          <p class="page-subtitle">
            18 worked sheets across calculus, algebra, physics, probability, and linear algebra. Open any sheet in Studio to edit, hide answers, or print.
          </p>
        </div>
        <button type="button" class="btn btn-sm ${state.hideAnswer ? 'is-toggled' : ''}" id="examples-toggle-answers">
          ${state.hideAnswer ? 'Answers Hidden (Self-Test)' : 'Hide Answers in Cards'}
        </button>
      </div>

      <div class="filter-bar" data-hero-enter>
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
                      : `<span style="color:var(--ink-muted);font-size:12px;">Hidden for self-test</span>`;
                  return `
                  <article class="glass-panel example-card" data-reveal data-sheen>
                    <div class="example-meta">
                      <span class="example-subject">${escapeHtml(ex.subject)}</span>
                      <span>${escapeHtml(ex.difficulty)} · ${escapeHtml(ex.preset)}</span>
                    </div>
                    <h2 class="example-title">${escapeHtml(ex.title)}</h2>
                    <p class="example-summary">${escapeHtml(ex.summary)}</p>
                    <div class="example-math-preview"><div>${mathHtml || escapeHtml(ex.title)}</div></div>
                    <div class="example-card-footer">
                      <span class="example-ans">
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
      <div class="page-hero" data-hero-enter>
        <div>
          <h1 class="page-title">Prompt Packs</h1>
          <p class="page-subtitle">
            Copy a prompt into any AI chat, then paste the reply into Studio to align steps, check notation, and print.
          </p>
        </div>
      </div>

      <div class="prompts-grid">
        ${PROMPT_PACKS.map(
          (pack) => `
          <article class="glass-panel prompt-card" data-reveal data-sheen>
            <div>
              <span class="toolbar-label">${escapeHtml(pack.id)} preset</span>
              <h2>${escapeHtml(pack.name)}</h2>
            </div>
            <p>${escapeHtml(pack.tagline)}</p>
            <p style="font-size:12.5px;color:var(--ink-muted);"><strong>Best for:</strong> ${escapeHtml(pack.bestFor)}</p>
            <pre class="prompt-pre">${escapeHtml(pack.prompt)}</pre>
            <div class="prompt-actions">
              <button type="button" class="btn btn-sm" data-switch-preset-studio="${pack.id}">Switch to ${escapeHtml(pack.id)}</button>
              <button type="button" class="btn btn-sm btn-primary" data-copy-prompt="${pack.id}">Copy Prompt</button>
            </div>
          </article>`
        ).join('')}
      </div>

      <section class="glass-panel architecture-callout" data-reveal>
        <div>
          <h3>Why you paste from your own AI</h3>
          <p>
            NotebookMath runs solely in your browser with no accounts and no API keys. Run these prompts in ChatGPT, Claude, Gemini, or a local model, then paste the output into Studio to format, check, and print.
          </p>
        </div>
        <button type="button" class="btn" id="prompts-go-studio">Back to Studio</button>
      </section>
    </main>
  `;
}

function renderApp(animateEntrance = true): void {
  applyPageSizeStyle();
  syncPresetSurface();
  mathField?.setView(state.view);

  const bodyHtml =
    state.view === 'studio'
      ? renderStudioViewHtml()
      : state.view === 'examples'
        ? renderExamplesViewHtml()
        : renderPromptsViewHtml();

  appEl.innerHTML = `
    <div class="app-shell">
      ${renderTopNavHtml()}
      ${bodyHtml}
    </div>
    ${renderExportDialogHtml(state.doc, state.exportTab, state.standaloneLatex)}
  `;

  bindEvents();
  initViewMotion({
    view: state.view,
    animateEntrance: animateEntrance || !hasRenderedOnce,
    onScrollProgress: (p) => mathField?.setScrollProgress(p),
  });
  hasRenderedOnce = true;
}

function openExportDialog(): void {
  const existing = document.getElementById('export-dialog') as HTMLDialogElement | null;
  if (!existing) return;
  refreshExportDialogContent();
  if (!existing.open) {
    existing.showModal();
  }
}

function refreshExportDialogContent(): void {
  const dialog = document.getElementById('export-dialog') as HTMLDialogElement | null;
  if (!dialog) return;
  const wasOpen = dialog.open;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = renderExportDialogHtml(state.doc, state.exportTab, state.standaloneLatex);
  const fresh = wrapper.firstElementChild as HTMLDialogElement;
  dialog.innerHTML = fresh.innerHTML;
  bindExportDialogInner(dialog);
  if (wasOpen && !dialog.open) dialog.showModal();
}

function bindPreviewRevealActions(container: Element): void {
  container.querySelector('[data-action="reveal-answer"]')?.addEventListener('click', () => {
    state.hideAnswer = false;
    state.revealAnswerOverride = false;
    persistState();
    renderApp(false);
  });
  container.querySelector('[data-action="reveal-steps"]')?.addEventListener('click', () => {
    state.hideSteps = false;
    state.revealStepsOverride = false;
    persistState();
    renderApp(false);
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
      renderApp(false);
      animateSheetSwap();
    });
  });
}

function bindExportDialogInner(dialog: HTMLDialogElement): void {
  dialog.querySelector('#export-modal-close')?.addEventListener('click', () => dialog.close());
  dialog.querySelector('#export-modal-done')?.addEventListener('click', () => dialog.close());

  dialog.querySelectorAll<HTMLButtonElement>('[data-export-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.exportTab = btn.dataset.exportTab as ExportTab;
      refreshExportDialogContent();
    });
  });

  dialog.querySelector('#toggle-standalone-latex')?.addEventListener('change', (e) => {
    state.standaloneLatex = (e.target as HTMLInputElement).checked;
    refreshExportDialogContent();
  });

  dialog.querySelector('#export-copy-btn')?.addEventListener('click', () => {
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

  const slug =
    (state.doc.title || 'notebookmath-sheet')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'sheet';

  dialog.querySelector('#export-download-json')?.addEventListener('click', () => {
    triggerFileDownload(`${slug}.json`, exportToJson(state.doc), 'application/json');
  });
  dialog.querySelector('#export-download-tex')?.addEventListener('click', () => {
    triggerFileDownload(`${slug}.tex`, exportToLatex(state.doc, state.standaloneLatex), 'application/x-tex');
  });
  dialog.querySelector('#export-download-md')?.addEventListener('click', () => {
    triggerFileDownload(`${slug}.md`, exportToMarkdown(state.doc), 'text/markdown');
  });

  dialog.querySelector('#export-import-json-input')?.addEventListener('change', async (e) => {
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
      state.view = 'studio';
      dialog.close();
      persistState();
      renderApp(false);
      animateSheetSwap();
      showToast(`Imported "${parsed.document.title}"`);
    } catch {
      showToast('Could not read JSON file');
    }
  });
}

function switchPreset(preset: PresetId): void {
  if (state.doc.preset === preset) return;
  state.doc = { ...state.doc, preset };
  persistState();
  syncPresetSurface();
  renderApp(false);
  animateSheetSwap();
}

function bindEvents(): void {
  // Navigation
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.view as ViewId;
      if (next === state.view) return;
      state.view = next;
      window.scrollTo({ top: 0, behavior: 'auto' });
      renderApp(true);
    });
  });

  // WCAG 2.2.2 Motion Pause/Play toggle
  document.getElementById('btn-toggle-motion')?.addEventListener('click', () => {
    state.motionPaused = !state.motionPaused;
    mathField?.setPaused(state.motionPaused);
    renderApp(false);
  });

  // Global Print & Export
  document.getElementById('btn-print-sheet')?.addEventListener('click', () => {
    if (state.view !== 'studio') {
      state.view = 'studio';
      renderApp(false);
    }
    window.setTimeout(() => window.print(), 60);
  });

  document.getElementById('btn-export-modal')?.addEventListener('click', () => {
    openExportDialog();
  });

  const exportDialog = document.getElementById('export-dialog') as HTMLDialogElement | null;
  if (exportDialog) {
    attachDialogLightDismissFallback(exportDialog);
    exportDialog.addEventListener('close', () => {
      exportDialog.returnValue = '';
    });
    bindExportDialogInner(exportDialog);
  }

  // Studio controls
  if (state.view === 'studio') {
    document.getElementById('hero-try-sample')?.addEventListener('click', () => {
      const sample = MESSY_LLM_SAMPLES[0];
      if (!sample) return;
      state.editorMode = 'paste';
      state.rawText = sample.raw;
      const parsed = parseDocumentInput(sample.raw, state.doc.preset);
      state.doc = { ...parsed.document, id: state.doc.id };
      state.parseDiagnostics = parsed.diagnostics;
      state.lintOpen = true;
      persistState();
      renderApp(false);
      animateSheetSwap();
      animateLintDrawer();
      showToast(`Loaded "${sample.label}" — review notation checks`);
    });

    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => switchPreset(btn.dataset.preset as PresetId));
    });

    document.querySelectorAll<HTMLButtonElement>('[data-showcase-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchPreset(btn.dataset.showcasePreset as PresetId);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-paper]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.paperSize = btn.dataset.paper as PaperSize;
        persistState();
        renderApp(false);
        animateSheetSwap();
      });
    });

    document.getElementById('toggle-hide-answer')?.addEventListener('click', () => {
      state.hideAnswer = !state.hideAnswer;
      state.revealAnswerOverride = false;
      persistState();
      renderApp(false);
    });

    document.getElementById('toggle-hide-steps')?.addEventListener('click', () => {
      state.hideSteps = !state.hideSteps;
      state.revealStepsOverride = false;
      persistState();
      renderApp(false);
    });

    document.getElementById('lint-pill-btn')?.addEventListener('click', () => {
      state.lintOpen = !state.lintOpen;
      renderApp(false);
      if (state.lintOpen) animateLintDrawer();
    });

    document.getElementById('btn-close-lint')?.addEventListener('click', () => {
      state.lintOpen = false;
      renderApp(false);
    });

    document.getElementById('btn-fix-all-safe')?.addEventListener('click', () => {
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
      showToast(
        applied > 0
          ? `Applied ${applied} automatic notation fix${applied > 1 ? 'es' : ''}`
          : 'No automatic fixes remaining'
      );
      renderApp(false);
      animateSheetSwap();
    });

    document.querySelectorAll<HTMLButtonElement>('[data-mobile-pane]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mobilePane = btn.dataset.mobilePane as MobilePane;
        renderApp(false);
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-editor-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.editorMode as EditorMode;
        if (nextMode === 'paste' && state.editorMode === 'structured') {
          state.rawText = docToRawText(state.doc);
        }
        state.editorMode = nextMode;
        renderApp(false);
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
      renderApp(false);
      animateSheetSwap();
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
      renderApp(false);
      showToast('Created blank sheet');
    });

    document.getElementById('btn-delete-draft')?.addEventListener('click', () => {
      if (state.drafts.length <= 1) {
        const blank = createEmptyDocument(state.doc.preset);
        state.drafts = deleteDraft(state.doc.id);
        state.doc = blank;
        state.rawText = '';
        persistState();
        renderApp(false);
        showToast('Draft cleared');
        return;
      }
      state.drafts = deleteDraft(state.doc.id);
      const next = state.drafts[0];
      state.doc = next;
      state.rawText = docToRawText(next);
      persistState();
      renderApp(false);
      showToast('Draft deleted');
    });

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
        const preservedId = state.doc.id;
        const nextPreset = parsed.sourceFormat === 'json' ? parsed.document.preset : state.doc.preset;
        state.doc = {
          ...parsed.document,
          id: preservedId,
          preset: nextPreset,
        };
        state.parseDiagnostics = parsed.diagnostics;
        persistState();
        syncPresetSurface();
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
        renderApp(false);
        animateSheetSwap();
        animateLintDrawer();
        showToast(`Loaded "${sample.label}" — review notation checks`);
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

    document.getElementById('btn-add-given')?.addEventListener('click', () => {
      state.doc.given = [...state.doc.given, ''];
      persistState();
      renderApp(false);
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
        renderApp(false);
      });
    });

    document.getElementById('btn-add-formula')?.addEventListener('click', () => {
      state.doc.formulas = [...state.doc.formulas, ''];
      persistState();
      renderApp(false);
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
        renderApp(false);
      });
    });

    document.getElementById('btn-add-step')?.addEventListener('click', () => {
      state.doc.steps = [...state.doc.steps, { align: '=', lhs: '', rhs: '', note: '' }];
      persistState();
      renderApp(false);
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
        renderApp(false);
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
      renderApp(false);
    });

    document.querySelectorAll<HTMLButtonElement>('[data-subject]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.exampleSubject = btn.dataset.subject || 'All';
        renderApp(false);
      });
    });

    const searchInput = document.getElementById('example-search-input') as HTMLInputElement | null;
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        state.exampleSearch = searchInput.value;
        const pos = searchInput.selectionStart;
        renderApp(false);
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
        window.scrollTo({ top: 0, behavior: 'auto' });
        renderApp(true);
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
        window.scrollTo({ top: 0, behavior: 'auto' });
        renderApp(true);
      });
    });
    document.getElementById('prompts-go-studio')?.addEventListener('click', () => {
      state.view = 'studio';
      window.scrollTo({ top: 0, behavior: 'auto' });
      renderApp(true);
    });
  }
}

window.addEventListener('beforeunload', () => {
  mathField?.dispose();
});

// Boot
renderApp(true);
void loadExamplesCatalog();
