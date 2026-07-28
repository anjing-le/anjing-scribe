import { EditorState, Transaction, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";

import { compositionGuard, compositionState } from "./compositionGuard";
import {
  createVoiceInputController,
  voiceInputExtension,
  voiceInputState,
} from "./voiceInputExtension";

interface StateHarness {
  view: EditorView;
  state: () => EditorState;
  transactionCount: () => number;
  lastTransaction: () => Transaction | null;
}

function createStateHarness(document: string): StateHarness {
  let state = EditorState.create({
    doc: document,
    extensions: [compositionState, voiceInputExtension()],
  });
  let transactions = 0;
  let lastTransaction: Transaction | null = null;

  // The controller intentionally relies only on EditorView.state/dispatch. A
  // state harness makes the history/anchor semantics testable without browser
  // layout APIs, keeping this suite fast and deterministic.
  const view = {
    get state() {
      return state;
    },
    dispatch(specification: TransactionSpec) {
      lastTransaction = state.update(specification);
      state = lastTransaction.state;
      transactions += 1;
    },
  } as unknown as EditorView;

  return {
    view,
    state: () => state,
    transactionCount: () => transactions,
    lastTransaction: () => lastTransaction,
  };
}

describe("voice input extension", () => {
  it("maps the recognition anchor through simultaneous keyboard edits", () => {
    const harness = createStateHarness("abcd");
    const voice = createVoiceInputController(harness.view);

    voice.begin(2);
    voice.setPartial("语音");
    harness.view.dispatch({ changes: { from: 2, insert: "X" } });

    expect(harness.state().field(voiceInputState)).toMatchObject({
      anchor: 3,
      partial: "语音",
    });

    voice.commitFinal("完成");
    expect(harness.state().doc.toString()).toBe("abX完成cd");
  });

  it("commits one voice final in one annotated document transaction", () => {
    const harness = createStateHarness("开头结尾");
    const voice = createVoiceInputController(harness.view);

    voice.setPartial("，中间", 2);
    const beforeCommit = harness.transactionCount();
    voice.commitFinal("，中间");

    expect(harness.transactionCount() - beforeCommit).toBe(1);
    expect(harness.state().doc.toString()).toBe("开头，中间结尾");
    expect(harness.state().field(voiceInputState)).toEqual({
      anchor: null,
      partial: "",
      pendingFinals: [],
    });
    expect(
      harness.lastTransaction()?.annotation(Transaction.userEvent),
    ).toBe("input.voice");
  });

  it("separates consecutive English recognition segments without changing Chinese spacing", () => {
    const english = createStateHarness("");
    const englishVoice = createVoiceInputController(english.view);
    englishVoice.begin();
    englishVoice.commitFinal("hello");
    englishVoice.begin();
    englishVoice.commitFinal("world");
    expect(english.state().doc.toString()).toBe("hello world");

    const chinese = createStateHarness("");
    const chineseVoice = createVoiceInputController(chinese.view);
    chineseVoice.begin();
    chineseVoice.commitFinal("安静");
    chineseVoice.begin();
    chineseVoice.commitFinal("写作");
    expect(chinese.state().doc.toString()).toBe("安静写作");
  });

  it("adds spaces only at adjacent ASCII word boundaries around the cursor", () => {
    const english = createStateHarness("helloworld");
    english.view.dispatch({
      selection: { anchor: 5 },
    });
    createVoiceInputController(english.view).commitFinal("gentle");
    expect(english.state().doc.toString()).toBe("hello gentle world");

    const mixed = createStateHarness("中文text");
    mixed.view.dispatch({ selection: { anchor: 2 } });
    createVoiceInputController(mixed.view).commitFinal("voice");
    expect(mixed.state().doc.toString()).toBe("中文voice text");
  });

  it("can cancel a partial without touching the Markdown document", () => {
    const harness = createStateHarness("原文");
    const voice = createVoiceInputController(harness.view);

    voice.setPartial("还没确认");
    voice.cancel();

    expect(harness.state().doc.toString()).toBe("原文");
    expect(harness.state().field(voiceInputState).anchor).toBeNull();
  });

  it("preserves a keyboard selection that moved away from the voice anchor", () => {
    const harness = createStateHarness("甲乙丙丁");
    const voice = createVoiceInputController(harness.view);

    voice.setPartial("语音", 1);
    harness.view.dispatch({ selection: { anchor: 4 } });
    voice.commitFinal("语音");

    expect(harness.state().doc.toString()).toBe("甲语音乙丙丁");
    expect(harness.state().selection.main.head).toBe(6);
  });

  it("defers a final result until the native IME composition ends", async () => {
    const parent = document.createElement("div");
    document.body.append(parent);
    const state = EditorState.create({
      doc: "正在拼音输入",
      extensions: [compositionGuard, voiceInputExtension()],
    });
    const view = new (await import("@codemirror/view")).EditorView({
      state,
      parent,
    });
    const voice = createVoiceInputController(view);

    view.contentDOM.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    voice.setPartial("，语音", 6);
    voice.commitFinal("，语音");

    expect(view.state.field(compositionState)).toBe(true);
    expect(view.state.doc.toString()).toBe("正在拼音输入");
    expect(view.state.field(voiceInputState).pendingFinals).toEqual([
      { text: "，语音", anchor: 6 },
    ]);

    view.contentDOM.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true }),
    );
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    expect(view.state.field(compositionState)).toBe(false);
    expect(view.state.doc.toString()).toBe("正在拼音输入，语音");
    expect(view.state.field(voiceInputState).pendingFinals).toEqual([]);

    view.destroy();
    parent.remove();
  });

  it("preserves a queued final when the next voice segment begins before compositionend", async () => {
    const parent = document.createElement("div");
    document.body.append(parent);
    const state = EditorState.create({
      doc: "甲乙丙丁",
      extensions: [compositionGuard, voiceInputExtension()],
    });
    const view = new (await import("@codemirror/view")).EditorView({
      state,
      parent,
    });
    const voice = createVoiceInputController(view);

    view.contentDOM.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    voice.setPartial("第一段", 2);
    voice.commitFinal("第一段");
    voice.begin(4);
    voice.setPartial("第二段");

    expect(view.state.field(voiceInputState)).toMatchObject({
      anchor: 4,
      partial: "第二段",
      pendingFinals: [{ text: "第一段", anchor: 2 }],
    });

    view.contentDOM.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true }),
    );
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    expect(view.state.doc.toString()).toBe("甲乙第一段丙丁");
    expect(view.state.field(voiceInputState)).toEqual({
      anchor: 7,
      partial: "第二段",
      pendingFinals: [],
    });

    voice.commitFinal("第二段");
    expect(view.state.doc.toString()).toBe("甲乙第一段丙丁第二段");

    view.destroy();
    parent.remove();
  });

  it("commits IME-deferred finals at their own mapped anchors", async () => {
    const parent = document.createElement("div");
    document.body.append(parent);
    const state = EditorState.create({
      doc: "甲乙丙丁",
      extensions: [compositionGuard, voiceInputExtension()],
    });
    const view = new (await import("@codemirror/view")).EditorView({
      state,
      parent,
    });
    const voice = createVoiceInputController(view);

    view.contentDOM.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    voice.setPartial("第一段", 1);
    voice.commitFinal("第一段");
    voice.setPartial("第二段", 4);
    voice.commitFinal("第二段");

    expect(view.state.field(voiceInputState).pendingFinals).toEqual([
      { text: "第一段", anchor: 1 },
      { text: "第二段", anchor: 4 },
    ]);

    view.contentDOM.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true }),
    );
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    expect(view.state.doc.toString()).toBe("甲第一段乙丙丁第二段");
    expect(view.state.field(voiceInputState).pendingFinals).toEqual([]);

    view.destroy();
    parent.remove();
  });
});
