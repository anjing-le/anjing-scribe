import type { EditorView } from "@codemirror/view";

export type FocusMode = "sentence" | "paragraph" | "off";

export type EditorColorScheme = "light" | "dark" | "system";

export interface FocusWritingEditorProps {
  value: string;
  onChange: (value: string) => void;
  focusMode?: FocusMode;
  typewriterMode?: boolean;
  inactiveOpacity?: number;
  typewriterPosition?: number;
  fontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
  colorScheme?: EditorColorScheme;
  /** Alias kept for app-level settings models that call this value `theme`. */
  theme?: EditorColorScheme;
  placeholder?: string;
  readOnly?: boolean;
  autoFocus?: boolean;
  className?: string;
  ariaLabel?: string;
  onReady?: (view: EditorView) => void;
}

export interface FocusWritingEditorHandle {
  focus: () => void;
  getView: () => EditorView | null;
  setVoicePartial: (text: string, at?: number) => void;
  commitVoice: (text: string) => void;
  cancelVoice: () => void;
  beginVoiceInput: (at?: number) => void;
  updateVoicePartial: (text: string) => void;
  /**
   * Inserts a recognition final as one CodeMirror transaction. If an IME
   * composition is active, the final is queued and inserted after compositionend.
   */
  commitVoiceInput: (text: string) => void;
  cancelVoiceInput: () => void;
}

export interface TextRange {
  from: number;
  to: number;
}
