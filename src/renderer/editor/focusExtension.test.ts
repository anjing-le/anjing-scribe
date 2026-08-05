import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";

import { compositionGuard } from "./compositionGuard";
import {
  focusWritingExtension,
  updateFocusConfiguration,
} from "./focusExtension";

const mountedViews: EditorView[] = [];

function mountEditor(document: string): EditorView {
  const parent = window.document.createElement("div");
  window.document.body.append(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc: document,
      selection: EditorSelection.cursor(document.indexOf("第二句")),
      extensions: [compositionGuard, focusWritingExtension()],
    }),
    parent,
  });
  mountedViews.push(view);
  return view;
}

afterEach(() => {
  for (const view of mountedViews.splice(0)) {
    const parent = view.dom.parentElement;
    view.destroy();
    parent?.remove();
  }
});

describe("focus writing extension", () => {
  it("removes all inactive decorations when focus is switched off", () => {
    const view = mountEditor("第一句。第二句。第三句。");
    expect(view.dom.querySelectorAll(".cm-focusWriting-inactive").length).toBeGreaterThan(0);

    updateFocusConfiguration(view, { mode: "off" });

    expect(view.dom.querySelectorAll(".cm-focusWriting-inactive")).toHaveLength(0);
  });

  it("maps old decoration positions during an IME edit and rebuilds afterward", () => {
    const view = mountEditor("第一句。第二句。第三句。");
    view.contentDOM.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );

    expect(() => {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: "短句。" },
        selection: EditorSelection.cursor(3),
      });
    }).not.toThrow();

    view.contentDOM.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true }),
    );
    expect(view.state.doc.toString()).toBe("短句。");
  });
});
