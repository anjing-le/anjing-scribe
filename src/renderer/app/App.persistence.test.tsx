import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { forwardRef, useImperativeHandle } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  MarkdownDocument,
  PublicSettings,
  Result,
  SaveDocumentResult,
  ScribeDesktopApi,
} from "../../shared/contracts";
import { DEFAULT_SETTINGS } from "./defaults";

vi.mock("../editor", () => ({
  FocusWritingEditor: forwardRef(function MockFocusWritingEditor(
    props: {
      ariaLabel?: string;
      colorScheme: PublicSettings["appearance"]["theme"];
      focusMode: PublicSettings["appearance"]["focusMode"];
      fontFamily: string;
      fontSize: number;
      inactiveOpacity: number;
      onChange(value: string): void;
      typewriterMode: boolean;
      typewriterPosition: number;
      value: string;
    },
    ref,
  ) {
    useImperativeHandle(ref, () => ({
      beginVoiceInput: vi.fn(),
      cancelVoice: vi.fn(),
      cancelVoiceInput: vi.fn(),
      commitVoice: vi.fn(),
      commitVoiceInput: vi.fn(),
      focus: vi.fn(),
      getView: () => null,
      setVoicePartial: vi.fn(),
      updateVoicePartial: vi.fn(),
    }));
    return (
      <textarea
        aria-label={props.ariaLabel}
        data-color-scheme={props.colorScheme}
        data-focus-mode={props.focusMode}
        data-font-family={props.fontFamily}
        data-font-size={props.fontSize}
        data-inactive-opacity={props.inactiveOpacity}
        data-typewriter-mode={String(props.typewriterMode)}
        data-typewriter-position={props.typewriterPosition}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        value={props.value}
      />
    );
  }),
}));

vi.mock("./hooks/useVoiceInput", () => ({
  useVoiceInput: () => ({
    clearError: vi.fn(),
    error: null,
    partial: "",
    status: { state: "idle", sessionId: null },
    stop: vi.fn().mockResolvedValue(undefined),
    toggle: vi.fn().mockResolvedValue(undefined),
  }),
}));

import { App } from "./App";

const REVISION = {
  modifiedAtMs: 1,
  size: 3,
  sha256: "revision",
};

const OLD_DOCUMENT: MarkdownDocument = {
  id: "old-document",
  path: "/稿件/旧稿.md",
  title: "旧稿",
  content: "旧稿原文",
  lastSavedAt: "2026-07-19T00:00:00.000Z",
  recovered: false,
  revision: REVISION,
};

const NEW_DOCUMENT: MarkdownDocument = {
  id: "new-document",
  path: null,
  title: "新稿",
  content: "全新且干净的稿件",
  lastSavedAt: null,
  recovered: false,
  revision: null,
};

const SECOND_NEW_DOCUMENT: MarkdownDocument = {
  ...NEW_DOCUMENT,
  id: "second-new-document",
  title: "第二篇新稿",
  content: "第二篇也是干净稿件",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => { resolve = next; });
  return { promise, resolve };
}

function createDesktopApi(
  saveResult: Promise<Result<SaveDocumentResult>> = Promise.resolve({
    ok: true,
    value: {
      path: "/稿件/未使用.md",
      title: "未使用",
      savedAt: "2026-07-19T00:00:00.000Z",
      revision: REVISION,
    },
  }),
) {
  const newDocument = vi.fn()
    .mockResolvedValueOnce({ ok: true, value: NEW_DOCUMENT })
    .mockResolvedValueOnce({ ok: true, value: SECOND_NEW_DOCUMENT });
  const api = {
    app: {
      getInfo: vi.fn().mockResolvedValue({
        ok: true,
        value: {
          name: "静写",
          version: "0.1.0",
          capabilities: {
            platform: "macos",
            architecture: "arm64",
            primaryShortcutModifier: "meta",
            primaryShortcutLabel: "⌘",
            windowControls: "traffic-lights",
            secureStorageName: "macOS Keychain",
            supportsVoiceInput: true,
            canRequestMicrophonePermission: true,
            updateInstallation: "manual",
          },
        },
      }),
    },
    ai: {
      cancel: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
      onEvent: vi.fn(() => vi.fn()),
      revise: vi.fn(),
    },
    documents: {
      discardRecovery: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
      listRecent: vi.fn().mockResolvedValue({ ok: true, value: [] }),
      listRecoveries: vi.fn().mockResolvedValue({ ok: true, value: [] }),
      newDocument,
      open: vi.fn().mockResolvedValue({ ok: true, value: OLD_DOCUMENT }),
      save: vi.fn().mockReturnValue(saveResult),
      saveAs: vi.fn().mockReturnValue(saveResult),
      writeRecovery: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
    },
    settings: {
      get: vi.fn().mockResolvedValue({ ok: true, value: DEFAULT_SETTINGS }),
      update: vi.fn().mockResolvedValue({ ok: true, value: DEFAULT_SETTINGS }),
    },
    window: {
      onCloseRequested: vi.fn(() => vi.fn()),
      resolveClose: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
      toggleFullscreen: vi.fn().mockResolvedValue({ ok: true, value: false }),
    },
  } as unknown as ScribeDesktopApi;
  return { api, newDocument };
}

async function renderApp(api: ScribeDesktopApi) {
  window.scribe = api;
  await act(async () => {
    render(<App />);
  });
  const editor = await screen.findByRole("textbox", { name: "Markdown 稿件" });
  await waitFor(() => expect(api.settings.get).toHaveBeenCalledOnce());
  return editor;
}

async function beginSaveThenDiscardIntoNewDocument(api: ScribeDesktopApi) {
  window.scribe = api;
  await act(async () => {
    render(<App />);
  });

  fireEvent.click(screen.getByRole("button", { name: /打开 Markdown/ }));
  const editor = await screen.findByRole("textbox", { name: "Markdown 稿件" });
  await waitFor(() => expect((editor as HTMLTextAreaElement).value).toBe(OLD_DOCUMENT.content));

  fireEvent.change(editor, { target: { value: "旧稿中尚未保存的修改" } });
  fireEvent.keyDown(window, { key: "s", metaKey: true });
  await waitFor(() => expect(api.documents.save).toHaveBeenCalledOnce());

  fireEvent.click(screen.getByRole("button", { name: /新建稿件/ }));
  const dialog = await screen.findByRole("alertdialog");
  const discard = screen.getByRole("button", { name: "不保存" });
  await waitFor(() => expect((discard as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(discard);
  await waitFor(() => expect((editor as HTMLTextAreaElement).value).toBe(NEW_DOCUMENT.content));
  await waitFor(() => expect(dialog.isConnected).toBe(false));
  return editor;
}

describe("App save binding across document transitions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    window.scribe = undefined;
  });

  it("uses the runtime primary shortcut capability", async () => {
    const pendingSave = Promise.resolve<Result<SaveDocumentResult>>({
      ok: false,
      error: { code: "CANCELLED", message: "cancelled", retryable: false },
    });
    const { api } = createDesktopApi(pendingSave);
    api.app.getInfo = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        name: "静写",
        version: "0.1.0",
        capabilities: {
          platform: "windows",
          architecture: "x64",
          primaryShortcutModifier: "control",
          primaryShortcutLabel: "Ctrl",
          windowControls: "native",
          secureStorageName: "系统安全存储",
          supportsVoiceInput: false,
          canRequestMicrophonePermission: false,
          updateInstallation: "manual",
        },
      },
    });
    const editor = await renderApp(api);
    await waitFor(() => expect(api.app.getInfo).toHaveBeenCalledOnce());
    fireEvent.change(editor, { target: { value: "Windows shortcut" } });
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => expect(api.documents.save).toHaveBeenCalledOnce());
  });

  it("does not let a late successful save replace the new document baseline", async () => {
    const pendingSave = deferred<Result<SaveDocumentResult>>();
    const { api, newDocument } = createDesktopApi(pendingSave.promise);
    await beginSaveThenDiscardIntoNewDocument(api);

    await act(async () => {
      pendingSave.resolve({
        ok: true,
        value: {
          path: OLD_DOCUMENT.path!,
          title: OLD_DOCUMENT.title,
          savedAt: "2026-07-19T01:00:00.000Z",
          revision: { ...REVISION, sha256: "saved-revision" },
        },
      });
      await pendingSave.promise;
    });
    await waitFor(() => expect(screen.queryByText("正在保存…")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /新建稿件/ }));
    await waitFor(() => expect(newDocument).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("does not show an old file conflict after the new document is adopted", async () => {
    const pendingSave = deferred<Result<SaveDocumentResult>>();
    const { api } = createDesktopApi(pendingSave.promise);
    await beginSaveThenDiscardIntoNewDocument(api);

    await act(async () => {
      pendingSave.resolve({
        ok: false,
        error: {
          code: "FILE_CONFLICT",
          message: "旧稿已在磁盘上变化",
          retryable: true,
          details: { path: OLD_DOCUMENT.path! },
        },
      });
      await pendingSave.promise;
    });

    await waitFor(() => expect(screen.queryByText("正在保存…")).toBeNull());
    expect(screen.queryByText("磁盘上的文件已经变化")).toBeNull();
    expect(screen.queryByText(OLD_DOCUMENT.path!)).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("App appearance settings lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    window.scribe = undefined;
  });

  it("previews appearance changes immediately and restores them on cancel without persisting", async () => {
    const { api } = createDesktopApi();
    const editor = await renderApp(api);

    expect(editor.getAttribute("data-color-scheme")).toBe("system");
    expect(editor.getAttribute("data-font-family")).toBe("Songti SC");
    expect(editor.getAttribute("data-font-size")).toBe("19");
    expect(editor.getAttribute("data-focus-mode")).toBe("sentence");
    expect(editor.getAttribute("data-typewriter-mode")).toBe("true");
    expect(editor.getAttribute("data-inactive-opacity")).toBe("0.3");
    expect(editor.getAttribute("data-typewriter-position")).toBe("0.45");

    fireEvent.click(screen.getByRole("button", { name: "打开设置" }));
    await screen.findByRole("dialog", { name: "让写作更像你" });

    fireEvent.click(screen.getByRole("button", { name: "深色" }));
    fireEvent.click(screen.getByRole("button", { name: /苹方/ }));
    fireEvent.change(document.getElementById("font-size")!, { target: { value: "23" } });
    fireEvent.click(screen.getByRole("button", { name: "当前段" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /打字机模式/ }));
    fireEvent.change(document.getElementById("inactive-opacity")!, { target: { value: "0.42" } });
    fireEvent.change(document.getElementById("typewriter-position")!, { target: { value: "0.52" } });

    await waitFor(() => {
      expect(editor.getAttribute("data-color-scheme")).toBe("dark");
      expect(editor.getAttribute("data-font-family")).toBe("PingFang SC");
      expect(editor.getAttribute("data-font-size")).toBe("23");
      expect(editor.getAttribute("data-focus-mode")).toBe("paragraph");
      expect(editor.getAttribute("data-typewriter-mode")).toBe("false");
      expect(editor.getAttribute("data-inactive-opacity")).toBe("0.42");
      expect(editor.getAttribute("data-typewriter-position")).toBe("0.52");
    });

    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "让写作更像你" })).toBeNull();
      expect(editor.getAttribute("data-color-scheme")).toBe("system");
      expect(editor.getAttribute("data-font-family")).toBe("Songti SC");
      expect(editor.getAttribute("data-font-size")).toBe("19");
      expect(editor.getAttribute("data-focus-mode")).toBe("sentence");
      expect(editor.getAttribute("data-typewriter-mode")).toBe("true");
      expect(editor.getAttribute("data-inactive-opacity")).toBe("0.3");
      expect(editor.getAttribute("data-typewriter-position")).toBe("0.45");
    });
    expect(api.settings.update).not.toHaveBeenCalled();
  });

  it("keeps the previewed appearance after settings are saved successfully", async () => {
    const { api } = createDesktopApi();
    const savedSettings = structuredClone(DEFAULT_SETTINGS);
    savedSettings.appearance = {
      ...savedSettings.appearance,
      theme: "dark",
      fontFamily: "Kaiti SC",
      fontSize: 24,
      focusMode: "paragraph",
      typewriterMode: false,
      inactiveOpacity: 0.4,
      typewriterPosition: 0.5,
    };
    vi.mocked(api.settings.update).mockResolvedValue({ ok: true, value: savedSettings });
    const editor = await renderApp(api);

    fireEvent.click(screen.getByRole("button", { name: "打开设置" }));
    await screen.findByRole("dialog", { name: "让写作更像你" });
    fireEvent.click(screen.getByRole("button", { name: "深色" }));
    fireEvent.click(screen.getByRole("button", { name: /楷体/ }));
    fireEvent.change(document.getElementById("font-size")!, { target: { value: "24" } });
    fireEvent.click(screen.getByRole("button", { name: "当前段" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /打字机模式/ }));
    fireEvent.change(document.getElementById("inactive-opacity")!, { target: { value: "0.4" } });
    fireEvent.change(document.getElementById("typewriter-position")!, { target: { value: "0.5" } });

    await waitFor(() => expect(editor.getAttribute("data-font-size")).toBe("24"));
    fireEvent.click(screen.getByRole("button", { name: "保存设置" }));

    await waitFor(() => expect(api.settings.update).toHaveBeenCalledOnce());
    expect(api.settings.update).toHaveBeenCalledWith(expect.objectContaining({
      appearance: savedSettings.appearance,
    }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "让写作更像你" })).toBeNull();
      expect(editor.getAttribute("data-color-scheme")).toBe("dark");
      expect(editor.getAttribute("data-font-family")).toBe("Kaiti SC");
      expect(editor.getAttribute("data-font-size")).toBe("24");
      expect(editor.getAttribute("data-focus-mode")).toBe("paragraph");
      expect(editor.getAttribute("data-typewriter-mode")).toBe("false");
      expect(editor.getAttribute("data-inactive-opacity")).toBe("0.4");
      expect(editor.getAttribute("data-typewriter-position")).toBe("0.5");
    });
  });
});
