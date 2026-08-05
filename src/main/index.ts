import { app, BrowserWindow, shell } from "electron";

import { AiService } from "./ai/ai-service";
import { AsrService } from "./asr/asr-service";
import { FileService } from "./file-service";
import { registerIpcHandlers } from "./ipc";
import { MicrophoneService } from "./microphone-service";
import { createRuntimeAppInfo } from "./platform";
import { SettingsStore } from "./settings-store";
import { UpdateService } from "./updates";
import { createMainWindow, markApplicationQuitRequested } from "./window";

app.setName("静写");

const acquiredLock = app.requestSingleInstanceLock();
if (!acquiredLock) app.quit();
else {
  let mainWindow: BrowserWindow | null = null;
  let removeIpcHandlers: (() => void) | null = null;
  let aiService: AiService | null = null;
  let voiceService: AsrService | null = null;
  let updateService: UpdateService | null = null;

  const openWindow = (): void => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      return;
    }
    mainWindow = createMainWindow();
    const ownerId = mainWindow.webContents.id;
    mainWindow.on("closed", () => {
      aiService?.disposeOwner(ownerId);
      voiceService?.dispose();
      mainWindow = null;
    });
  };

  app.on("second-instance", openWindow);
  app.whenReady().then(async () => {
    const settings = new SettingsStore(app.getPath("userData"));
    const files = new FileService(app.getPath("userData"), () => mainWindow);
    aiService = new AiService(settings);
    voiceService = new AsrService(settings);
    updateService = new UpdateService({
      userDataPath: app.getPath("userData"),
      tempPath: app.getPath("temp"),
      appVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      fetch: globalThis.fetch,
      openExternal: async (url) => { await shell.openExternal(url); },
      openPath: (path) => shell.openPath(path),
    });
    await updateService.initialize((await settings.get()).updates?.autoCheck ?? true);
    removeIpcHandlers = registerIpcHandlers({
      appInfo: createRuntimeAppInfo({
        name: app.getName(),
        version: app.getVersion(),
        platform: process.platform,
        architecture: process.arch,
      }),
      files,
      settings,
      updates: updateService,
      ai: aiService,
      voice: voiceService,
      microphone: new MicrophoneService(),
      getWindow: () => mainWindow,
    });
    openWindow();
    app.on("activate", openWindow);
  }).catch((error: unknown) => {
    console.error("Failed to start Scribe", error);
    app.quit();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("before-quit", () => {
    markApplicationQuitRequested();
  });
  app.on("will-quit", () => {
    removeIpcHandlers?.();
    removeIpcHandlers = null;
    aiService?.dispose();
    voiceService?.dispose();
    updateService?.dispose();
  });
}
