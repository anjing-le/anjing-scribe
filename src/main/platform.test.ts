import { describe, expect, it } from "vitest";

import { createPlatformCapabilities, createRuntimeAppInfo } from "./platform";

describe("platform capabilities", () => {
  it("preserves the validated macOS behavior", () => {
    expect(createRuntimeAppInfo({
      name: "静写",
      version: "0.1.0",
      platform: "darwin",
      architecture: "arm64",
    })).toEqual({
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
    });
  });

  it("reserves Windows capabilities without claiming unvalidated voice support", () => {
    expect(createPlatformCapabilities("win32", "x64")).toMatchObject({
      platform: "windows",
      architecture: "x64",
      primaryShortcutModifier: "control",
      primaryShortcutLabel: "Ctrl",
      windowControls: "native",
      secureStorageName: "系统安全存储",
      supportsVoiceInput: false,
      canRequestMicrophonePermission: false,
      updateInstallation: "manual",
    });
  });

  it("maps unsupported runtime values to explicit unknown capabilities", () => {
    expect(createPlatformCapabilities("aix", "riscv64")).toMatchObject({
      platform: "unknown",
      architecture: "unknown",
      primaryShortcutModifier: "control",
    });
  });
});
