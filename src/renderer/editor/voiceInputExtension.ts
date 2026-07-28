import { isolateHistory } from "@codemirror/commands";
import {
  EditorSelection,
  StateEffect,
  StateField,
  Transaction,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

import { compositionState } from "./compositionGuard";

export interface VoiceInputState {
  anchor: number | null;
  partial: string;
  pendingFinals: readonly PendingVoiceFinal[];
}

export interface PendingVoiceFinal {
  text: string;
  anchor: number;
}

export interface VoiceInputController {
  begin: (at?: number) => void;
  setPartial: (text: string, at?: number) => void;
  commitFinal: (text: string) => void;
  cancel: () => void;
}

const beginVoiceInputEffect = StateEffect.define<number>();
const setVoicePartialEffect = StateEffect.define<string>();
const queueVoiceFinalEffect = StateEffect.define<PendingVoiceFinal>();
const shiftPendingVoiceFinalEffect = StateEffect.define<null>();
const clearVoiceInputEffect = StateEffect.define<null>();

const EMPTY_VOICE_STATE: VoiceInputState = {
  anchor: null,
  partial: "",
  pendingFinals: [],
};

const ASCII_WORD_EDGE = /^[A-Za-z0-9]$/;

function needsAsciiWordSpace(left: string, right: string): boolean {
  return ASCII_WORD_EDGE.test(left) && ASCII_WORD_EDGE.test(right);
}

function prepareVoiceInsertion(view: EditorView, anchor: number, text: string): string {
  let insertion = text;
  const left = anchor > 0 ? view.state.doc.sliceString(anchor - 1, anchor) : "";
  const right = anchor < view.state.doc.length
    ? view.state.doc.sliceString(anchor, anchor + 1)
    : "";
  if (needsAsciiWordSpace(left, insertion[0] ?? "")) insertion = ` ${insertion}`;
  if (needsAsciiWordSpace(insertion.at(-1) ?? "", right)) insertion = `${insertion} `;
  return insertion;
}

function clampAnchor(anchor: number, documentLength: number): number {
  return Math.min(documentLength, Math.max(0, anchor));
}

export const voiceInputState = StateField.define<VoiceInputState>({
  create: () => EMPTY_VOICE_STATE,
  update(value, transaction) {
    let next = value;

    if (transaction.docChanged && (next.anchor !== null || next.pendingFinals.length > 0)) {
      next = {
        ...next,
        // assoc=1 keeps dictated text after keyboard text inserted at the same
        // position while recognition is still producing a partial.
        anchor: next.anchor === null
          ? null
          : transaction.changes.mapPos(next.anchor, 1),
        pendingFinals: next.pendingFinals.map((pending) => ({
          ...pending,
          anchor: transaction.changes.mapPos(pending.anchor, 1),
        })),
      };
    }

    for (const effect of transaction.effects) {
      if (effect.is(beginVoiceInputEffect)) {
        next = {
          ...next,
          anchor: clampAnchor(effect.value, transaction.newDoc.length),
          partial: "",
        };
      } else if (effect.is(setVoicePartialEffect)) {
        next = { ...next, partial: effect.value };
      } else if (effect.is(queueVoiceFinalEffect)) {
        next = {
          ...next,
          // The finalized segment no longer owns the active anchor. A following
          // begin() may now establish the next segment without erasing this one.
          anchor: null,
          partial: "",
          pendingFinals: [
            ...next.pendingFinals,
            {
              text: effect.value.text,
              anchor: clampAnchor(effect.value.anchor, transaction.newDoc.length),
            },
          ],
        };
      } else if (effect.is(shiftPendingVoiceFinalEffect)) {
        next = { ...next, pendingFinals: next.pendingFinals.slice(1) };
      } else if (effect.is(clearVoiceInputEffect)) {
        next = EMPTY_VOICE_STATE;
      }
    }

    return next;
  },
});

class VoiceGhostWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }

  eq(other: VoiceGhostWidget): boolean {
    return other.text === this.text;
  }

  toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-voiceInput-ghost";
    element.textContent = this.text;
    element.setAttribute("aria-label", `语音识别中：${this.text}`);
    return element;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function voiceDecorations(state: VoiceInputState): DecorationSet {
  if (state.partial && state.anchor !== null) {
    return Decoration.set([
      Decoration.widget({
        widget: new VoiceGhostWidget(state.partial),
        side: 1,
      }).range(state.anchor),
    ]);
  }

  const queued = state.pendingFinals
    .filter((pending) => pending.text.length > 0)
    .map((pending) =>
      Decoration.widget({
        widget: new VoiceGhostWidget(pending.text),
        side: 1,
      }).range(pending.anchor),
    );
  return queued.length > 0 ? Decoration.set(queued, true) : Decoration.none;
}

function selectionBelongsToAnchor(view: EditorView, anchor: number): boolean {
  const selection = view.state.selection.main;
  return selection.empty && selection.head === anchor;
}

function commitFinalNow(view: EditorView, text: string): void {
  const voice = view.state.field(voiceInputState);
  const anchor = clampAnchor(
    voice.anchor ?? view.state.selection.main.head,
    view.state.doc.length,
  );

  if (text.length === 0) {
    view.dispatch({ effects: clearVoiceInputEffect.of(null) });
    return;
  }

  const insertion = prepareVoiceInsertion(view, anchor, text);
  const advanceSelection = selectionBelongsToAnchor(view, anchor);

  // Change, selection, ghost removal and history annotation are intentionally in
  // one dispatch: one voice final therefore corresponds to one undo transaction.
  view.dispatch({
    changes: { from: anchor, insert: insertion },
    selection: advanceSelection
      ? EditorSelection.cursor(anchor + insertion.length)
      : undefined,
    effects: clearVoiceInputEffect.of(null),
    annotations: [
      Transaction.userEvent.of("input.voice"),
      Transaction.addToHistory.of(true),
      isolateHistory.of("full"),
    ],
  });
}

function commitPendingFinalNow(view: EditorView, text: string, queuedAnchor: number): void {
  const anchor = clampAnchor(queuedAnchor, view.state.doc.length);

  if (text.length === 0) {
    view.dispatch({ effects: shiftPendingVoiceFinalEffect.of(null) });
    return;
  }

  const insertion = prepareVoiceInsertion(view, anchor, text);
  const advanceSelection = selectionBelongsToAnchor(view, anchor);

  // Only the committed queue head is cleared. Every following segment and an
  // active partial keep their own anchors, mapped through this insertion.
  view.dispatch({
    changes: { from: anchor, insert: insertion },
    selection: advanceSelection
      ? EditorSelection.cursor(anchor + insertion.length)
      : undefined,
    effects: shiftPendingVoiceFinalEffect.of(null),
    annotations: [
      Transaction.userEvent.of("input.voice"),
      Transaction.addToHistory.of(true),
      isolateHistory.of("full"),
    ],
  });
}

function commitPendingFinalsNow(view: EditorView): void {
  while (!view.state.field(compositionState)) {
    const pending = view.state.field(voiceInputState).pendingFinals[0];
    if (!pending) return;
    commitPendingFinalNow(view, pending.text, pending.anchor);
  }
}

class DeferredVoiceFinalPlugin {
  private destroyed = false;

  update(update: ViewUpdate): void {
    const compositionEnded =
      update.startState.field(compositionState) &&
      !update.state.field(compositionState);
    if (!compositionEnded) return;

    if (update.state.field(voiceInputState).pendingFinals.length === 0) return;

    // A ViewPlugin must not dispatch recursively from update(). The microtask also
    // lets the browser finish its compositionend edit before voice insertion.
    queueMicrotask(() => {
      if (this.destroyed) return;
      if (update.view.state.field(compositionState)) return;
      commitPendingFinalsNow(update.view);
    });
  }

  destroy(): void {
    this.destroyed = true;
  }
}

const deferredVoiceFinalPlugin = ViewPlugin.fromClass(
  DeferredVoiceFinalPlugin,
);

const voiceInputTheme = EditorView.baseTheme({
  ".cm-voiceInput-ghost": {
    color: "var(--scribe-accent, #7c6fe8)",
    opacity: "0.62",
    whiteSpace: "pre-wrap",
    textDecoration: "underline dotted",
    textUnderlineOffset: "0.22em",
    pointerEvents: "none",
  },
  "@media (prefers-reduced-motion: no-preference)": {
    ".cm-voiceInput-ghost": {
      animation: "cm-voiceInput-pulse 1.4s ease-in-out infinite alternate",
    },
  },
  "@keyframes cm-voiceInput-pulse": {
    from: { opacity: "0.46" },
    to: { opacity: "0.74" },
  },
});

export function voiceInputExtension(): Extension {
  return [
    voiceInputState,
    EditorView.decorations.compute([voiceInputState], (state) =>
      voiceDecorations(state.field(voiceInputState)),
    ),
    deferredVoiceFinalPlugin,
    voiceInputTheme,
  ];
}

export function createVoiceInputController(
  view: EditorView,
): VoiceInputController {
  const begin = (at = view.state.selection.main.head): void => {
    view.dispatch({ effects: beginVoiceInputEffect.of(at) });
  };

  const setPartial = (text: string, at?: number): void => {
    const effects: StateEffect<unknown>[] = [];
    if (at !== undefined || view.state.field(voiceInputState).anchor === null) {
      effects.push(
        beginVoiceInputEffect.of(at ?? view.state.selection.main.head),
      );
    }
    effects.push(setVoicePartialEffect.of(text));
    view.dispatch({ effects });
  };

  const commitFinal = (text: string): void => {
    if (view.state.field(compositionState)) {
      const voice = view.state.field(voiceInputState);
      const anchor = clampAnchor(
        voice.anchor ?? view.state.selection.main.head,
        view.state.doc.length,
      );
      view.dispatch({ effects: queueVoiceFinalEffect.of({ text, anchor }) });
      return;
    }
    commitFinalNow(view, text);
  };

  return {
    begin,
    setPartial,
    commitFinal,
    cancel: () =>
      view.dispatch({ effects: clearVoiceInputEffect.of(null) }),
  };
}
