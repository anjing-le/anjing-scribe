import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RuntimeAppInfo, ScribeDesktopApi } from "../../../shared/contracts";
import { DEFAULT_SETTINGS } from "../defaults";
import { SettingsPanel } from "./SettingsPanel";

const MAC_APP_INFO = {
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
} satisfies RuntimeAppInfo;

function installDesktopApi(selectModelDirectory: ReturnType<typeof vi.fn>) {
  Object.defineProperty(window, "scribe", {
    configurable: true,
    value: {
      voice: { selectModelDirectory },
    } as unknown as ScribeDesktopApi,
  });
}

afterEach(() => {
  Reflect.deleteProperty(window, "scribe");
});

describe("SettingsPanel appearance preview", () => {
  it("previews every appearance control immediately without saving", async () => {
    const onPreviewAppearance = vi.fn();
    const onSave = vi.fn().mockResolvedValue(false);
    const user = userEvent.setup();

    render(
      <SettingsPanel
        appInfo={MAC_APP_INFO}
        error={null}
        onClose={vi.fn()}
        onPreviewAppearance={onPreviewAppearance}
        onSave={onSave}
        open
        saving={false}
        settings={structuredClone(DEFAULT_SETTINGS)}
      />,
    );

    const expectedAppearance = structuredClone(DEFAULT_SETTINGS.appearance);

    await user.click(screen.getByRole("button", { name: "深色" }));
    expectedAppearance.theme = "dark";
    expect(onPreviewAppearance).toHaveBeenLastCalledWith(expectedAppearance);

    await user.click(screen.getByRole("button", { name: /Avenir/ }));
    expectedAppearance.fontFamily = "Avenir Next";
    expect(onPreviewAppearance).toHaveBeenLastCalledWith(expectedAppearance);

    fireEvent.change(screen.getByRole("slider", { name: /字号/ }), { target: { value: "24" } });
    expectedAppearance.fontSize = 24;
    expect(onPreviewAppearance).toHaveBeenLastCalledWith(expectedAppearance);

    await user.click(screen.getByRole("button", { name: "当前段" }));
    expectedAppearance.focusMode = "paragraph";
    expect(onPreviewAppearance).toHaveBeenLastCalledWith(expectedAppearance);

    await user.click(screen.getByRole("checkbox", { name: /打字机模式/ }));
    expectedAppearance.typewriterMode = false;
    expect(onPreviewAppearance).toHaveBeenLastCalledWith(expectedAppearance);

    fireEvent.change(screen.getByRole("slider", { name: /非当前文字亮度/ }), { target: { value: "0.42" } });
    expectedAppearance.inactiveOpacity = 0.42;
    expect(onPreviewAppearance).toHaveBeenLastCalledWith(expectedAppearance);

    fireEvent.change(screen.getByRole("slider", { name: /打字机位置/ }), { target: { value: "0.5" } });
    expectedAppearance.typewriterPosition = 0.5;
    expect(onPreviewAppearance).toHaveBeenLastCalledWith(expectedAppearance);

    expect(onPreviewAppearance).toHaveBeenCalledTimes(7);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("keeps AI and voice edits draft-only when the panel is cancelled", async () => {
    const onClose = vi.fn();
    const onPreviewAppearance = vi.fn();
    const onSave = vi.fn().mockResolvedValue(false);
    const user = userEvent.setup();

    render(
      <SettingsPanel
        appInfo={MAC_APP_INFO}
        error={null}
        onClose={onClose}
        onPreviewAppearance={onPreviewAppearance}
        onSave={onSave}
        open
        saving={false}
        settings={structuredClone(DEFAULT_SETTINGS)}
      />,
    );

    const baseUrl = screen.getByLabelText("Base URL");
    const model = screen.getByLabelText("Model");
    const apiKey = screen.getByLabelText(/API Key/);
    const modelDirectory = screen.getByLabelText("模型目录");

    await user.clear(baseUrl);
    await user.type(baseUrl, "https://example.com/v1");
    await user.type(model, "example-model");
    await user.type(apiKey, "secret-key");
    await user.type(modelDirectory, "/Users/writer/models/local");

    expect(onPreviewAppearance).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onPreviewAppearance).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("SettingsPanel model directory picker", () => {
  it("explains and disables model selection when this version does not support voice", async () => {
    const selectModelDirectory = vi.fn();
    installDesktopApi(selectModelDirectory);
    const unsupportedInfo: RuntimeAppInfo = {
      ...MAC_APP_INFO,
      capabilities: {
        ...MAC_APP_INFO.capabilities,
        platform: "windows",
        architecture: "x64",
        primaryShortcutModifier: "control",
        primaryShortcutLabel: "Ctrl",
        windowControls: "native",
        secureStorageName: "系统安全存储",
        supportsVoiceInput: false,
        canRequestMicrophonePermission: false,
      },
    };

    render(
      <SettingsPanel
        appInfo={unsupportedInfo}
        error={null}
        onClose={vi.fn()}
        onPreviewAppearance={vi.fn()}
        onSave={vi.fn().mockResolvedValue(false)}
        open
        saving={false}
        settings={structuredClone(DEFAULT_SETTINGS)}
      />,
    );

    expect(screen.getByText("当前版本不支持本地语音。")).toBeTruthy();
    expect((screen.getByRole("button", { name: "选择…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(selectModelDirectory).not.toHaveBeenCalled();
  });

  it("writes a selected native directory into the settings draft", async () => {
    const selectedPath = "/Users/writer/models/paraformer";
    const selectModelDirectory = vi.fn().mockResolvedValue({ ok: true, value: selectedPath });
    const onSave = vi.fn().mockResolvedValue(false);
    installDesktopApi(selectModelDirectory);
    const user = userEvent.setup();

    render(
      <SettingsPanel
        appInfo={MAC_APP_INFO}
        error={null}
        onClose={vi.fn()}
        onPreviewAppearance={vi.fn()}
        onSave={onSave}
        open
        saving={false}
        settings={structuredClone(DEFAULT_SETTINGS)}
      />,
    );

    await user.click(screen.getByRole("button", { name: "选择…" }));
    const directoryInput = screen.getByLabelText("模型目录") as HTMLInputElement;
    await waitFor(() => expect(directoryInput.value).toBe(selectedPath));

    await user.click(screen.getByRole("button", { name: "保存设置" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      voice: expect.objectContaining({ modelDirectory: selectedPath }),
    }));
  });

  it("keeps the existing draft and shows no error when selection is cancelled", async () => {
    const existingPath = "/Users/writer/models/existing";
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.voice.modelDirectory = existingPath;
    const selectModelDirectory = vi.fn().mockResolvedValue({ ok: true, value: null });
    installDesktopApi(selectModelDirectory);
    const user = userEvent.setup();

    render(
      <SettingsPanel
        appInfo={MAC_APP_INFO}
        error={null}
        onClose={vi.fn()}
        onPreviewAppearance={vi.fn()}
        onSave={vi.fn().mockResolvedValue(false)}
        open
        saving={false}
        settings={settings}
      />,
    );

    await user.click(screen.getByRole("button", { name: "选择…" }));
    const directoryInput = screen.getByLabelText("模型目录") as HTMLInputElement;
    await waitFor(() => expect(directoryInput.value).toBe(existingPath));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("SettingsPanel updates", () => {
  it("toggles automatic checks and can request a manual check", async () => {
    const onSave = vi.fn().mockResolvedValue(false);
    const onCheckUpdates = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(
      <SettingsPanel
        appInfo={MAC_APP_INFO}
        error={null}
        onCheckUpdates={onCheckUpdates}
        onClose={vi.fn()}
        onPreviewAppearance={vi.fn()}
        onSave={onSave}
        open
        saving={false}
        settings={structuredClone(DEFAULT_SETTINGS)}
        updatesAvailable
      />,
    );

    await user.click(screen.getByRole("checkbox", { name: /自动检查更新/ }));
    await user.click(screen.getByRole("button", { name: "手动检查更新" }));
    expect(onCheckUpdates).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      updates: { autoCheck: false },
    }));
  });
});
