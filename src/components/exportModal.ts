import type { NotebookDocument } from '../types';
import {
  encodeDocumentToHash,
  exportToJson,
  exportToLatex,
  exportToMarkdown,
} from '../exporter/exporters';
import { escapeHtml } from '../utils/katexRender';

export type ExportTab = 'latex' | 'markdown' | 'json' | 'share';

export function renderExportModalHtml(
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
    helperText = 'Portable NotebookMath schema backup. Re-import anytime with zero backend.';
  } else {
    const hash = encodeDocumentToHash(doc);
    const base = `${window.location.origin}${window.location.pathname}`;
    content = `${base}${hash}`;
    helperText = 'Client-side URL hash (contains the sheet directly in the fragment — never sent to a server). Avoid putting sensitive data in shared links.';
  }

  return `
    <div class="modal-backdrop" id="export-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="export-modal-title">
      <div class="modal-card">
        <div class="modal-header">
          <h2 id="export-modal-title">Export &amp; Backup</h2>
          <button type="button" class="icon-btn" id="export-modal-close" aria-label="Close export modal">✕</button>
        </div>

        <div class="modal-tabs" role="tablist">
          <button type="button" class="modal-tab ${activeTab === 'latex' ? 'is-active' : ''}" data-export-tab="latex" role="tab">LaTeX</button>
          <button type="button" class="modal-tab ${activeTab === 'markdown' ? 'is-active' : ''}" data-export-tab="markdown" role="tab">Markdown</button>
          <button type="button" class="modal-tab ${activeTab === 'json' ? 'is-active' : ''}" data-export-tab="json" role="tab">JSON Backup</button>
          <button type="button" class="modal-tab ${activeTab === 'share' ? 'is-active' : ''}" data-export-tab="share" role="tab">Share URL Hash</button>
        </div>

        <div class="modal-body">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <span style="font-size:12px;color:var(--ink-secondary);">${escapeHtml(helperText)}</span>
            ${
              activeTab === 'latex'
                ? `<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;white-space:nowrap;">
                    <input type="checkbox" id="toggle-standalone-latex" ${standaloneLatex ? 'checked' : ''} />
                    Full .tex preamble
                  </label>`
                : ''
            }
          </div>
          <pre class="export-pre" id="export-output-pre">${escapeHtml(content)}</pre>
        </div>

        <div class="modal-footer">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            ${
              activeTab === 'json'
                ? `<button type="button" class="btn btn-sm" id="export-download-json">Download .json</button>
                   <label class="btn btn-sm" style="cursor:pointer;">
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
          <div style="display:flex;align-items:center;gap:8px;">
            <button type="button" class="btn" id="export-modal-done">Close</button>
            <button type="button" class="btn btn-primary" id="export-copy-btn">
              ${activeTab === 'share' ? 'Copy Share Link' : 'Copy to Clipboard'}
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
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
