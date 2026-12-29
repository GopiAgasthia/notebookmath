import type { NotebookDocument, PaperSize, PresetId } from './types';
import { sanitizeDocument } from './parser/parser';

const DRAFTS_KEY = 'notebookmath.drafts.v1';
const SETTINGS_KEY = 'notebookmath.settings.v1';

export interface StudioSettings {
  activeDraftId: string | null;
  paperSize: PaperSize;
  preset: PresetId;
  hideAnswer: boolean;
  hideSteps: boolean;
}

const DEFAULT_SETTINGS: StudioSettings = {
  activeDraftId: null,
  paperSize: 'A4',
  preset: 'board',
  hideAnswer: false,
  hideSteps: false,
};

export function loadDrafts(): NotebookDocument[] {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => sanitizeDocument(item))
      .filter((doc): doc is NotebookDocument => doc !== null);
  } catch {
    return [];
  }
}

export function saveDrafts(drafts: NotebookDocument[]): boolean {
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
    return true;
  } catch {
    return false;
  }
}

export function upsertDraft(doc: NotebookDocument): NotebookDocument[] {
  const drafts = loadDrafts();
  const stamped: NotebookDocument = {
    ...doc,
    updatedAt: new Date().toISOString(),
  };
  const idx = drafts.findIndex((d) => d.id === stamped.id);
  if (idx >= 0) {
    drafts[idx] = stamped;
  } else {
    drafts.unshift(stamped);
  }
  // Keep latest 30 drafts to stay well within localStorage quota
  const trimmed = drafts.slice(0, 30);
  saveDrafts(trimmed);
  return trimmed;
}

export function deleteDraft(id: string): NotebookDocument[] {
  const filtered = loadDrafts().filter((d) => d.id !== id);
  saveDrafts(filtered);
  return filtered;
}

export function loadSettings(): StudioSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<StudioSettings>;
    return {
      activeDraftId: typeof parsed.activeDraftId === 'string' ? parsed.activeDraftId : null,
      paperSize: parsed.paperSize === 'Letter' ? 'Letter' : 'A4',
      preset:
        parsed.preset === 'board' || parsed.preset === 'lecture' || parsed.preset === 'scratchpad'
          ? parsed.preset
          : 'board',
      hideAnswer: Boolean(parsed.hideAnswer),
      hideSteps: Boolean(parsed.hideSteps),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: StudioSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private mode failures
  }
}
