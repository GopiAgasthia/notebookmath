export type PresetId = 'board' | 'lecture' | 'scratchpad';

export type PaperSize = 'A4' | 'Letter';

export type Severity = 'error' | 'warning' | 'info';

export type AlignmentOperator = '=' | '≈' | '≤' | '≥' | '<' | '>' | '→' | '⇒' | '⟺' | '';

export interface StepItem {
  align: AlignmentOperator;
  lhs: string;
  rhs: string;
  note: string;
}

export interface LintFix {
  label: string;
  apply: (doc: NotebookDocument) => NotebookDocument;
}

export interface LintWarning {
  id: string;
  rule: string;
  severity: Severity;
  field: string;
  message: string;
  snippet?: string;
  fix?: LintFix;
}

export interface SerializableWarning {
  rule: string;
  severity: Severity;
  field: string;
  message: string;
}

export interface ParseDiagnostic {
  severity: Severity;
  message: string;
  line?: number;
}

export interface NotebookDocument {
  id: string;
  preset: PresetId;
  title: string;
  subject?: string;
  difficulty?: 'Foundation' | 'Intermediate' | 'Advanced';
  problem: string;
  given: string[];
  formulas: string[];
  steps: StepItem[];
  answer: string;
  units: string | null;
  domain?: string | null;
  warnings: SerializableWarning[];
  updatedAt?: string;
}

export interface ParseResult {
  document: NotebookDocument;
  diagnostics: ParseDiagnostic[];
  sourceFormat: 'json' | 'structured-text' | 'raw-llm';
}

export interface ExampleMeta {
  id: string;
  title: string;
  subject: string;
  difficulty: 'Foundation' | 'Intermediate' | 'Advanced';
  preset: PresetId;
  file: string;
  summary: string;
}
