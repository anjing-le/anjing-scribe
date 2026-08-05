import { systemPreferences } from "electron";

import type { MicrophonePermission, MicrophonePermissionStatus } from "../shared/contracts";
import { ServiceError } from "./errors";

function currentStatus(): MicrophonePermissionStatus {
  if (process.platform !== "darwin" && process.platform !== "win32") return "unknown";
  const status = systemPreferences.getMediaAccessStatus("microphone");
  if (
    status === "granted" ||
    status === "denied" ||
    status === "restricted" ||
    status === "not-determined"
  ) {
    return status;
  }
  return "unknown";
}

export class MicrophoneService {
  getPermission(): MicrophonePermission {
    const status = currentStatus();
    return {
      status,
      canRequest: process.platform === "darwin" && status === "not-determined",
    };
  }

  async requestPermission(): Promise<MicrophonePermission> {
    const before = this.getPermission();
    if (before.status === "granted" || !before.canRequest) return before;
    if (process.platform !== "darwin") {
      throw new ServiceError("PERMISSION_DENIED", "请在系统设置中允许静写访问麦克风");
    }
    const granted = await systemPreferences.askForMediaAccess("microphone");
    const after = this.getPermission();
    return { status: granted ? "granted" : after.status, canRequest: false };
  }
}
