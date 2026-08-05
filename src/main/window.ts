import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { app, BrowserWindow, session } from "electron";

import type { WindowCloseResolution } from "../shared/contracts";
import { IPC } from "../shared/ipc";
import { ServiceError } from "./errors";

const RENDERER_ENTRY = join(__dirname, "../renderer/index.html");
const RENDERER_ENTRY_URL = pathToFileURL(RENDERER_ENTRY).href;

interface CloseState {
  allowClose: boolean;
  requestId: string | null;
}

const closeStates = new WeakMap<BrowserWindow, CloseState>();
let applicationQuitRequested = false;

function getDevelopmentRendererUrl(): string | undefined {
  // Never let an inherited environment variable redirect a packaged build to
  // an untrusted page that would still receive the privileged preload bridge.
  return app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
}

export function isTrustedAppUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    const developmentUrl = getDevelopmentRendererUrl();
    if (developmentUrl) return url.origin === new URL(developmentUrl).origin;
    return url.href === RENDERER_ENTRY_URL;
  } catch {
    return false;
  }
}

export function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 900,
    minHeight: 620,
    show: false,
    title: "静写",
    backgroundColor: "#f4f1ea",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 18 },
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: true,
    },
  });

  const closeState: CloseState = { allowClose: false, requestId: null };
  closeStates.set(window, closeState);
  window.on("close", (event) => {
    if (closeState.allowClose) return;
    // There cannot be user-authored state before the renderer has loaded, and
    // no renderer exists to answer a close request at that point.
    if (window.webContents.isLoadingMainFrame() || window.webContents.isDestroyed()) {
      closeState.allowClose = true;
      return;
    }
    event.preventDefault();
    if (closeState.requestId) return;
    closeState.requestId = randomUUID();
    window.webContents.send(IPC.window.closeRequested, { requestId: closeState.requestId });
  });

  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (!isTrustedAppUrl(url)) event.preventDefault();
  });
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());

  const appSession = session.defaultSession;
  appSession.setPermissionCheckHandler((webContents, permission, _requestingOrigin, details) => {
    if (webContents?.id !== window.webContents.id || !isTrustedAppUrl(webContents.getURL())) return false;
    if (permission !== "media") return false;
    return details.mediaType === "audio";
  });
  appSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const mediaTypes = "mediaTypes" in details ? details.mediaTypes : undefined;
    const trusted =
      webContents.id === window.webContents.id &&
      isTrustedAppUrl(webContents.getURL()) &&
      permission === "media" &&
      Array.isArray(mediaTypes) &&
      mediaTypes.length > 0 &&
      mediaTypes.every((type) => type === "audio");
    callback(trusted);
  });

  window.once("ready-to-show", () => window.show());
  const developmentUrl = getDevelopmentRendererUrl();
  if (developmentUrl) void window.loadURL(developmentUrl);
  else void window.loadFile(RENDERER_ENTRY);
  return window;
}

export function markApplicationQuitRequested(): void {
  applicationQuitRequested = true;
}

export function resolveWindowClose(window: BrowserWindow, resolution: WindowCloseResolution): void {
  const state = closeStates.get(window);
  if (!state || state.requestId !== resolution.requestId) {
    throw new ServiceError("INVALID_ARGUMENT", "关窗请求已经失效");
  }
  state.requestId = null;
  if (resolution.action === "cancel") {
    applicationQuitRequested = false;
    return;
  }

  const shouldFinishApplicationQuit = applicationQuitRequested;
  applicationQuitRequested = false;
  state.allowClose = true;
  if (shouldFinishApplicationQuit) {
    window.once("closed", () => app.quit());
  }
  window.close();
}
