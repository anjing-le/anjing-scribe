import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import {
  bracketMatching,
  defaultHighlightStyle,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  Transaction,
} from "@codemirror/state";
import {
  highlightSelectionMatches,
  search,
  searchKeymap,
} from "@codemirror/search";
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightSpecialChars,
  keymap,
  placeholder as placeholderExtension,
} from "@codemirror/view";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import {
  colorTheme,
  editorChromeTheme,
  fontTheme,
} from "./appearance";
import { compositionGuard } from "./compositionGuard";
import {
  focusWritingExtension,
  updateFocusConfiguration,
} from "./focusExtension";
import {
  typewriterExtension,
  updateTypewriterConfiguration,
} from "./typewriterExtension";
import type {
  EditorColorScheme,
  FocusWritingEditorHandle,
  FocusWritingEditorProps,
} from "./types";
import {
  createVoiceInputController,
  type VoiceInputController,
  voiceInputExtension,
} from "./voiceInputExtension";

const DEFAULT_FONT =
  '"Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", "Hiragino Mincho ProN", ui-serif, Georgia, serif';

const externalDocumentSync = Annotation.define<boolean>();

function systemPrefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

function useResolvedColorScheme(
  requested: EditorColorScheme,
): Exclude<EditorColorScheme, "system"> {
  const [systemDark, setSystemDark] = useState(systemPrefersDark);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }

    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent): void => setSystemDark(event.matches);
    setSystemDark(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  return requested === "system" ? (systemDark ? "dark" : "light") : requested;
}

export const FocusWritingEditor = forwardRef<
  FocusWritingEditorHandle,
  FocusWritingEditorProps
>(function FocusWritingEditor(
  {
    value,
    onChange,
    focusMode = "sentence",
    typewriterMode = false,
    inactiveOpacity = 0.28,
    typewriterPosition = 0.45,
    fontFamily = DEFAULT_FONT,
    fontSize = 18,
    lineHeight = 1.9,
    colorScheme,
    theme,
    placeholder = "让思绪自然落下……",
    readOnly = false,
    autoFocus = false,
    className,
    ariaLabel = "稿件正文",
    onReady,
  },
  forwardedRef,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const voiceControllerRef = useRef<VoiceInputController | null>(null);
  const onChangeRef = useRef(onChange);
  const onReadyRef = useRef(onReady);
  const themeCompartmentRef = useRef(new Compartment());
  const fontCompartmentRef = useRef(new Compartment());
  const readOnlyCompartmentRef = useRef(new Compartment());
  const placeholderCompartmentRef = useRef(new Compartment());
  const accessibilityCompartmentRef = useRef(new Compartment());
  const requestedColorScheme = colorScheme ?? theme ?? "system";
  const resolvedColorScheme = useResolvedColorScheme(requestedColorScheme);

  onChangeRef.current = onChange;
  onReadyRef.current = onReady;

  useImperativeHandle(
    forwardedRef,
    () => {
      const controller = (): VoiceInputController | null =>
        voiceControllerRef.current;

      return {
        focus: () => viewRef.current?.focus(),
        getView: () => viewRef.current,
        setVoicePartial: (text, at) => controller()?.setPartial(text, at),
        commitVoice: (text) => controller()?.commitFinal(text),
        cancelVoice: () => controller()?.cancel(),
        beginVoiceInput: (at) => controller()?.begin(at),
        updateVoicePartial: (text) => controller()?.setPartial(text),
        commitVoiceInput: (text) => controller()?.commitFinal(text),
        cancelVoiceInput: () => controller()?.cancel(),
      };
    },
    [],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const state = EditorState.create({
      doc: value,
      extensions: [
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        bracketMatching(),
        markdown(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        search({ top: true }),
        highlightSelectionMatches(),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          indentWithTab,
        ]),
        EditorView.lineWrapping,
        compositionGuard,
        focusWritingExtension({ mode: focusMode, inactiveOpacity }),
        typewriterExtension({
          enabled: typewriterMode,
          position: typewriterPosition,
        }),
        voiceInputExtension(),
        editorChromeTheme,
        themeCompartmentRef.current.of(colorTheme(resolvedColorScheme)),
        fontCompartmentRef.current.of(
          fontTheme({ fontFamily, fontSize, lineHeight }),
        ),
        readOnlyCompartmentRef.current.of([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
        ]),
        placeholderCompartmentRef.current.of(
          placeholderExtension(placeholder),
        ),
        accessibilityCompartmentRef.current.of(
          EditorView.contentAttributes.of({
            "aria-label": ariaLabel,
            spellcheck: "true",
          }),
        ),
        EditorView.updateListener.of((update) => {
          if (
            update.docChanged &&
            !update.transactions.some((transaction) =>
              transaction.annotation(externalDocumentSync),
            )
          ) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    voiceControllerRef.current = createVoiceInputController(view);
    onReadyRef.current?.(view);

    if (autoFocus) requestAnimationFrame(() => view.focus());

    return () => {
      voiceControllerRef.current = null;
      viewRef.current = null;
      view.destroy();
    };
    // All mutable options below are reconfigured without rebuilding EditorView.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === value) return;

    const head = Math.min(view.state.selection.main.head, value.length);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      selection: EditorSelection.cursor(head),
      annotations: [
        externalDocumentSync.of(true),
        Transaction.addToHistory.of(false),
      ],
    });
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    updateFocusConfiguration(view, { mode: focusMode, inactiveOpacity });
  }, [focusMode, inactiveOpacity]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    updateTypewriterConfiguration(view, {
      enabled: typewriterMode,
      position: typewriterPosition,
    });
  }, [typewriterMode, typewriterPosition]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(
        colorTheme(resolvedColorScheme),
      ),
    });
  }, [resolvedColorScheme]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: fontCompartmentRef.current.reconfigure(
        fontTheme({ fontFamily, fontSize, lineHeight }),
      ),
    });
  }, [fontFamily, fontSize, lineHeight]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: placeholderCompartmentRef.current.reconfigure(
        placeholderExtension(placeholder),
      ),
    });
  }, [placeholder]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: accessibilityCompartmentRef.current.reconfigure(
        EditorView.contentAttributes.of({
          "aria-label": ariaLabel,
          spellcheck: "true",
        }),
      ),
    });
  }, [ariaLabel]);

  return (
    <div
      ref={hostRef}
      className={["focus-writing-editor", className].filter(Boolean).join(" ")}
      style={{ height: "100%", minHeight: 0 }}
    />
  );
});

FocusWritingEditor.displayName = "FocusWritingEditor";
