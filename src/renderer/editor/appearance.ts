import { EditorView } from "@codemirror/view";

import type { EditorColorScheme } from "./types";

export interface FontConfiguration {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
}

const LIGHT_COLORS = {
  background: "#fbfaf7",
  foreground: "#26251f",
  caret: "#7566dc",
  selection: "rgba(117, 102, 220, 0.20)",
  gutter: "#aaa69b",
};

const DARK_COLORS = {
  background: "#171713",
  foreground: "#e8e5dc",
  caret: "#b6aaf8",
  selection: "rgba(182, 170, 248, 0.22)",
  gutter: "#77736b",
};

export function colorTheme(colorScheme: Exclude<EditorColorScheme, "system">) {
  const colors = colorScheme === "dark" ? DARK_COLORS : LIGHT_COLORS;
  return EditorView.theme(
    {
      "&": {
        height: "100%",
        color: colors.foreground,
        backgroundColor: colors.background,
        "--scribe-accent": colors.caret,
        "--scribe-selection": colors.selection,
      },
      ".cm-scroller": {
        overflow: "auto",
        scrollbarGutter: "stable",
      },
      ".cm-content": {
        width: "100%",
        maxWidth: "760px",
        flexGrow: "0",
        minHeight: "100%",
        margin: "0 auto",
        padding: "max(12vh, 64px) clamp(28px, 7vw, 84px) 45vh",
        caretColor: colors.caret,
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: colors.caret,
        borderLeftWidth: "2px",
      },
      ".cm-gutters": {
        color: colors.gutter,
        backgroundColor: colors.background,
        border: "none",
      },
      ".cm-activeLine, .cm-activeLineGutter": {
        backgroundColor: "transparent",
      },
      ".cm-panels": {
        color: colors.foreground,
        backgroundColor: colors.background,
      },
    },
    { dark: colorScheme === "dark" },
  );
}

export function fontTheme(configuration: FontConfiguration) {
  const fontSize = Number.isFinite(configuration.fontSize)
    ? Math.min(32, Math.max(12, configuration.fontSize))
    : 18;
  const lineHeight = Number.isFinite(configuration.lineHeight)
    ? Math.min(2.4, Math.max(1.35, configuration.lineHeight))
    : 1.9;

  return EditorView.theme({
    ".cm-content": {
      fontFamily: configuration.fontFamily,
      fontSize: `${fontSize}px`,
      lineHeight: String(lineHeight),
      fontVariantLigatures: "common-ligatures",
      textRendering: "optimizeLegibility",
    },
    ".cm-line": {
      padding: "0",
    },
  });
}

export const editorChromeTheme = EditorView.baseTheme({
  "&": {
    fontSynthesis: "none",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-scroller": {
    fontFamily: "inherit",
  },
  ".cm-tooltip": {
    border: "none",
    borderRadius: "10px",
    boxShadow: "0 12px 36px rgba(0, 0, 0, 0.14)",
    overflow: "hidden",
  },
  "@media (max-width: 720px)": {
    ".cm-content": {
      paddingLeft: "24px",
      paddingRight: "24px",
    },
  },
});
