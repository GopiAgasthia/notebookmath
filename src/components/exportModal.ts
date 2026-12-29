import type { NotebookDocument } from '../types';
import {
  encodeDocumentToHash,
  exportToJson,
  exportToLatex,
  exportToMarkdown,
} from '../exporter/exporters';
import { escapeHtml } from '../utils/katexRender';

export type ExportTab = 'latex' | 'markdown' | 'json' | 'share';

export function renderExportDialogHtml(
  doc: NotebookDocument,
  activeTab: ExportTab,
  standaloneLatex: boolean
): string {
  let content = '';
  let helperText = '';

  if (activeTab === 'latex') {
    content = exportToLatex(doc, standaloneLatex);
    helperText = standaloneLatex
      ? 'Full standalone .tex article ready for Overleaf or local pdflatex.'
      : 'Section snippet with align* derivation and boxed final answer.';
  } else if (activeTab === 'markdown') {
    content = exportToMarkdown(doc);
    helperText = 'Compatible with Obsidian, Notion, GitHub, and Markdown math editors.';
  } else if (activeTab === 'json') {
    content = exportToJson(doc);
    helperText = 'Save a .json copy of this sheet and import it later in any browser.';
  } else {
    const hash = encodeDocumentToHash(doc);
    const base = `${window.location.origin}${window.location.pathname}`;
    content = `${base}${hash}`;
    helperText = 'Stored after # in the URL so browsers never send your sheet to a server.';
  }

  return `
    <dialog id="export-dialog" class="export-dialog no-print" closedby="any" aria-labelledby="export-dialog-title">
      <div class="dialog-inner">
        <div class="dialog-header">
          <div>
            <h1 id="export-dialog-title" class="dialog-title">Export &amp; Backup</h1>
            <p class="dialog-subtitle">${escapeHtml(doc.title || 'Untitled Math Sheet')}</p>
          </div>
          <button type="button" class="icon-btn" id="export-modal-close" aria-label="Close export dialog">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
            </svg>
          </button>
        </div>

        <div class="dialog-tabs" role="tablist" aria-label="Export format">
          <button type="button" class="dialog-tab ${activeTab === 'latex' ? 'is-active' : ''}" data-export-tab="latex" role="tab" aria-selected="${activeTab === 'latex'}">LaTeX</button>
          <button type="button" class="dialog-tab ${activeTab === 'markdown' ? 'is-active' : ''}" data-export-tab="markdown" role="tab" aria-selected="${activeTab === 'markdown'}">Markdown</button>
          <button type="button" class="dialog-tab ${activeTab === 'json' ? 'is-active' : ''}" data-export-tab="json" role="tab" aria-selected="${activeTab === 'json'}">JSON Backup</button>
          <button type="button" class="dialog-tab ${activeTab === 'share' ? 'is-active' : ''}" data-export-tab="share" role="tab" aria-selected="${activeTab === 'share'}">Share Link</button>
        </div>

        <div class="dialog-body">
          <div class="dialog-meta-row">
            <span class="dialog-helper">${escapeHtml(helperText)}</span>
            ${
              activeTab === 'latex'
                ? `<label class="dialog-check">
                    <input type="checkbox" id="toggle-standalone-latex" ${standaloneLatex ? 'checked' : ''} />
                    <span>Full .tex preamble</span>
                  </label>`
                : ''
            }
          </div>
          <pre class="export-pre" id="export-output-pre">${escapeHtml(content)}</pre>
        </div>

        <div class="dialog-footer">
          <div class="dialog-footer-left">
            ${
              activeTab === 'json'
                ? `<button type="button" class="btn btn-sm" id="export-download-json">Download .json</button>
                   <label class="btn btn-sm file-btn">
                     Import .json
                     <input type="file" id="export-import-json-input" accept="application/json,.json" hidden />
                   </label>`
                : activeTab === 'latex'
                  ? `<button type="button" class="btn btn-sm" id="export-download-tex">Download .tex</button>`
                  : activeTab === 'markdown'
                    ? `<button type="button" class="btn btn-sm" id="export-download-md">Download .md</button>`
                    : ''
            }
          </div>
          <div class="dialog-footer-right">
            <button type="button" class="btn" id="export-modal-done">Close</button>
            <button type="button" class="btn btn-primary" id="export-copy-btn">
              ${activeTab === 'share' ? 'Copy Share Link' : 'Copy to Clipboard'}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  `;
}

export function attachDialogLightDismissFallback(dialog: HTMLDialogElement): void {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e: PointerEvent) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (e) => {
    pressedOutside = outside(e);
  });
  dialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && outside(e)) dialog.close();
  });
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
