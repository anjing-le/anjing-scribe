import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

import { compositionState } from "./compositionGuard";

export interface TypewriterConfiguration {
  enabled: boolean;
  position: number;
}

const DEFAULT_CONFIGURATION: TypewriterConfiguration = {
  enabled: false,
  position: 0.45,
};

function clampPosition(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CONFIGURATION.position;
  return Math.min(0.9, Math.max(0.1, value));
}

function normalizeConfiguration(
  configuration: Partial<TypewriterConfiguration>,
): TypewriterConfiguration {
  return {
    enabled: configuration.enabled ?? DEFAULT_CONFIGURATION.enabled,
    position: clampPosition(
      configuration.position ?? DEFAULT_CONFIGURATION.position,
    ),
  };
}

export const setTypewriterConfiguration =
  StateEffect.define<Partial<TypewriterConfiguration>>();

export const typewriterConfigurationState =
  StateField.define<TypewriterConfiguration>({
    create: () => DEFAULT_CONFIGURATION,
    update(value, transaction) {
      for (const effect of transaction.effects) {
        if (effect.is(setTypewriterConfiguration)) {
          value = normalizeConfiguration({ ...value, ...effect.value });
        }
      }
      return value;
    },
  });

interface TypewriterMeasurement {
  scrollTop: number;
  reducedMotion: boolean;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

class TypewriterViewPlugin {
  private scheduled = false;

  constructor(private readonly view: EditorView) {}

  update(update: ViewUpdate): void {
    const configuration = update.state.field(typewriterConfigurationState);
    if (!configuration.enabled || update.state.field(compositionState)) return;

    const configurationChanged =
      update.startState.field(typewriterConfigurationState) !== configuration;
    const compositionEnded =
      update.startState.field(compositionState) &&
      !update.state.field(compositionState);

    // Deliberately ignore viewport-only updates so smooth scrolling never fights
    // the user's manual scroll. Cursor/input/config changes establish the anchor.
    if (
      update.docChanged ||
      update.selectionSet ||
      configurationChanged ||
      compositionEnded
    ) {
      this.schedule();
    }
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;

    this.view.requestMeasure<TypewriterMeasurement>({
      read: (view) => {
        const configuration = view.state.field(typewriterConfigurationState);
        const caret = view.coordsAtPos(view.state.selection.main.head, 1);
        if (!caret) {
          return {
            scrollTop: view.scrollDOM.scrollTop,
            reducedMotion: true,
          };
        }

        const scroller = view.scrollDOM;
        const scrollerBox = scroller.getBoundingClientRect();
        const caretCenter = (caret.top + caret.bottom) / 2 - scrollerBox.top;
        const target = scroller.clientHeight * configuration.position;
        const delta = caretCenter - target;
        const deadZone = Math.max(4, view.defaultLineHeight * 0.42);

        if (Math.abs(delta) <= deadZone) {
          return {
            scrollTop: scroller.scrollTop,
            reducedMotion: true,
          };
        }

        const maximum = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        return {
          scrollTop: Math.min(maximum, Math.max(0, scroller.scrollTop + delta)),
          reducedMotion: prefersReducedMotion(),
        };
      },
      write: (measurement, view) => {
        this.scheduled = false;
        if (
          !view.state.field(typewriterConfigurationState).enabled ||
          view.state.field(compositionState)
        ) {
          return;
        }

        const scroller = view.scrollDOM;
        if (Math.abs(scroller.scrollTop - measurement.scrollTop) < 1) return;
        scroller.scrollTo({
          top: measurement.scrollTop,
          behavior: measurement.reducedMotion ? "auto" : "smooth",
        });
      },
    });
  }

  destroy(): void {
    this.scheduled = false;
  }
}

const typewriterViewPlugin = ViewPlugin.fromClass(TypewriterViewPlugin);

export function typewriterExtension(
  configuration: Partial<TypewriterConfiguration> = {},
): Extension {
  const normalized = normalizeConfiguration(configuration);
  return [
    typewriterConfigurationState.init(() => normalized),
    typewriterViewPlugin,
  ];
}

export function updateTypewriterConfiguration(
  view: EditorView,
  configuration: Partial<TypewriterConfiguration>,
): void {
  view.dispatch({ effects: setTypewriterConfiguration.of(configuration) });
}
