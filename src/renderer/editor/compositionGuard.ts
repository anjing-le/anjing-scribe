import { StateEffect, StateField } from "@codemirror/state";
import { ViewPlugin } from "@codemirror/view";

const setComposingEffect = StateEffect.define<boolean>();

export const compositionState = StateField.define<boolean>({
  create: () => false,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setComposingEffect)) value = effect.value;
    }
    return value;
  },
});

const compositionEvents = ViewPlugin.define(() => ({}), {
  eventHandlers: {
    compositionstart(_event, view) {
      if (!view.state.field(compositionState)) {
        view.dispatch({ effects: setComposingEffect.of(true) });
      }
      return false;
    },
    compositionend(_event, view) {
      if (view.state.field(compositionState)) {
        view.dispatch({ effects: setComposingEffect.of(false) });
      }
      return false;
    },
  },
});

/** Add once per editor. Focus and typewriter plugins use this shared IME gate. */
export const compositionGuard = [compositionState, compositionEvents];
