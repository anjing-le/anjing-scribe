import { StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

import { compositionState } from "./compositionGuard";
import { focusRangeAtDocument } from "./segments";
import type { FocusMode, TextRange } from "./types";

export interface FocusConfiguration {
  mode: FocusMode;
  inactiveOpacity: number;
}

const DEFAULT_CONFIGURATION: FocusConfiguration = {
  mode: "sentence",
  inactiveOpacity: 0.28,
};

function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CONFIGURATION.inactiveOpacity;
  return Math.min(1, Math.max(0.08, value));
}

function normalizeConfiguration(
  configuration: Partial<FocusConfiguration>,
): FocusConfiguration {
  return {
    mode: configuration.mode ?? DEFAULT_CONFIGURATION.mode,
    inactiveOpacity: clampOpacity(
      configuration.inactiveOpacity ?? DEFAULT_CONFIGURATION.inactiveOpacity,
    ),
  };
}

export const setFocusConfiguration =
  StateEffect.define<Partial<FocusConfiguration>>();

export const focusConfigurationState = StateField.define<FocusConfiguration>({
  create: () => DEFAULT_CONFIGURATION,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setFocusConfiguration)) {
        value = normalizeConfiguration({ ...value, ...effect.value });
      }
    }
    return value;
  },
});

/**
 * Returns only the portions of visible ranges outside the active content. This
 * helper is deliberately pure so range behavior can be verified without a DOM.
 */
export function inactiveVisibleRanges(
  visibleRanges: readonly TextRange[],
  activeRange: TextRange,
): TextRange[] {
  const inactive: TextRange[] = [];

  for (const visible of visibleRanges) {
    if (visible.to <= activeRange.from || visible.from >= activeRange.to) {
      if (visible.from < visible.to) inactive.push({ ...visible });
      continue;
    }

    if (visible.from < activeRange.from) {
      inactive.push({
        from: visible.from,
        to: Math.min(visible.to, activeRange.from),
      });
    }
    if (visible.to > activeRange.to) {
      inactive.push({
        from: Math.max(visible.from, activeRange.to),
        to: visible.to,
      });
    }
  }

  return inactive.filter((range) => range.from < range.to);
}

function buildDecorations(view: EditorView): DecorationSet {
  const configuration = view.state.field(focusConfigurationState);
  if (configuration.mode === "off") return Decoration.none;

  const activeRange = focusRangeAtDocument(
    view.state.doc,
    view.state.selection.main.head,
    configuration.mode,
  );
  if (!activeRange) return Decoration.none;

  const mark = Decoration.mark({
    class: "cm-focusWriting-inactive",
    attributes: {
      style: `opacity: ${configuration.inactiveOpacity}`,
      "aria-hidden": "false",
    },
  });
  const ranges = inactiveVisibleRanges(view.visibleRanges, activeRange).map(
    (range) => mark.range(range.from, range.to),
  );
  return Decoration.set(ranges, true);
}

class FocusViewPlugin {
  decorations: DecorationSet;

  constructor(view: EditorView) {
    this.decorations = buildDecorations(view);
  }

  update(update: ViewUpdate): void {
    // During composition, preserve the last stable segmentation and avoid any
    // selection-driven DOM decoration work. Existing ranges still have to map
    // through IME edits so CodeMirror never sees stale document positions.
    // compositionend triggers one full rebuild.
    if (update.state.field(compositionState)) {
      if (update.docChanged) {
        this.decorations = this.decorations.map(update.changes);
      }
      return;
    }

    const configurationChanged =
      update.startState.field(focusConfigurationState) !==
      update.state.field(focusConfigurationState);
    const compositionEnded =
      update.startState.field(compositionState) &&
      !update.state.field(compositionState);

    if (
      update.docChanged ||
      update.selectionSet ||
      update.viewportChanged ||
      configurationChanged ||
      compositionEnded
    ) {
      this.decorations = buildDecorations(update.view);
    }
  }
}

const focusViewPlugin = ViewPlugin.fromClass(FocusViewPlugin, {
  decorations: (plugin) => plugin.decorations,
});

const focusBaseTheme = EditorView.baseTheme({
  ".cm-focusWriting-inactive": {
    transition: "opacity 160ms ease",
  },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    // Selection stays legible even when it crosses an inactive range.
    backgroundColor: "var(--scribe-selection, rgba(91, 141, 239, 0.26)) !important",
  },
  "@media (prefers-reduced-motion: reduce)": {
    ".cm-focusWriting-inactive": {
      transition: "none",
    },
  },
});

export function focusWritingExtension(
  configuration: Partial<FocusConfiguration> = {},
): Extension {
  const normalized = normalizeConfiguration(configuration);
  return [
    focusConfigurationState.init(() => normalized),
    focusViewPlugin,
    focusBaseTheme,
  ];
}

export function updateFocusConfiguration(
  view: EditorView,
  configuration: Partial<FocusConfiguration>,
): void {
  view.dispatch({ effects: setFocusConfiguration.of(configuration) });
}
