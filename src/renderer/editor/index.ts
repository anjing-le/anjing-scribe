export { FocusWritingEditor } from "./FocusWritingEditor";
export {
  colorTheme,
  editorChromeTheme,
  fontTheme,
  type FontConfiguration,
} from "./appearance";
export {
  focusWritingExtension,
  inactiveVisibleRanges,
  setFocusConfiguration,
  updateFocusConfiguration,
  type FocusConfiguration,
} from "./focusExtension";
export {
  focusRangeAtDocument,
  paragraphRangeAt,
  paragraphRangeAtDocument,
  sentenceRangeAt,
  splitSentenceRanges,
} from "./segments";
export {
  typewriterExtension,
  updateTypewriterConfiguration,
  type TypewriterConfiguration,
} from "./typewriterExtension";
export type {
  EditorColorScheme,
  FocusMode,
  FocusWritingEditorHandle,
  FocusWritingEditorProps,
  TextRange,
} from "./types";
export {
  createVoiceInputController,
  voiceInputExtension,
  voiceInputState,
  type VoiceInputController,
  type VoiceInputState,
} from "./voiceInputExtension";
