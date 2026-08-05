import type {
  DesktopArchitecture,
  DesktopPlatform,
  PlatformCapabilities,
  RuntimeAppInfo,
} from "../shared/contracts";

export interface RuntimeAppInfoSource {
  name: string;
  version: string;
  platform: NodeJS.Platform;
  architecture: string;
}

export function createRuntimeAppInfo(source: RuntimeAppInfoSource): RuntimeAppInfo {
  return {
    name: source.name,
    version: source.version,
    capabilities: createPlatformCapabilities(source.platform, source.architecture),
  };
}

export function createPlatformCapabilities(
  nodePlatform: NodeJS.Platform,
  nodeArchitecture: string,
): PlatformCapabilities {
  const platform = mapPlatform(nodePlatform);
  const isMac = platform === "macos";
  return {
    platform,
    architecture: mapArchitecture(nodeArchitecture),
    primaryShortcutModifier: isMac ? "meta" : "control",
    primaryShortcutLabel: isMac ? "⌘" : "Ctrl",
    windowControls: isMac ? "traffic-lights" : "native",
    secureStorageName: isMac ? "macOS Keychain" : "系统安全存储",
    // v0.1 has only been validated and packaged on macOS. Windows support can
    // enable this after its native ASR and permission path pass validation.
    supportsVoiceInput: isMac,
    canRequestMicrophonePermission: isMac,
    // Unsigned releases deliberately stop at a verified download and let the
    // user install it. This remains explicit even if another platform is added.
    updateInstallation: "manual",
  };
}

function mapPlatform(platform: NodeJS.Platform): DesktopPlatform {
  if (platform === "darwin") return "macos";
  if (platform === "win32") return "windows";
  if (platform === "linux") return "linux";
  return "unknown";
}

function mapArchitecture(architecture: string): DesktopArchitecture {
  if (architecture === "arm64" || architecture === "x64" || architecture === "ia32") {
    return architecture;
  }
  return "unknown";
}
