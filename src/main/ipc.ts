import { BrowserWindow, ipcMain } from "electron";
import type { IpcMainEvent, IpcMainInvokeEvent, WebContents } from "electron";

import type {
  AiProviderKind,
  AiStreamEvent,
  DocumentChangeEvent,
  MarkdownDocument,
  RuntimeAppInfo,
  SecretUpdate,
  WindowCloseResolution,
} from "../shared/contracts";
import { IPC } from "../shared/ipc";
import { AiService } from "./ai/ai-service";
import { AsrService } from "./asr/asr-service";
import { fail, resultOf } from "./errors";
import { ServiceError, toAppError } from "./errors";
import { FileService } from "./file-service";
import { MicrophoneService } from "./microphone-service";
import { selectModelDirectory } from "./model-directory-picker";
import { SettingsStore } from "./settings-store";
import { assertIdentifier, assertOneOf, assertRecord, assertString } from "./validation";
import { isTrustedAppUrl, resolveWindowClose } from "./window";

interface DesktopServices {
  appInfo: RuntimeAppInfo;
  files: FileService;
  settings: SettingsStore;
  ai: AiService;
  voice: AsrService;
  microphone: MicrophoneService;
  getWindow: () => BrowserWindow | null;
}

type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown> | unknown;

export function registerIpcHandlers(services: DesktopServices): () => void {
  const channels: string[] = [];
  const handle = (channel: string, handler: InvokeHandler, fallbackMessage?: string): void => {
    channels.push(channel);
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      try {
        assertTrustedSender(event, services.getWindow());
      } catch (error) {
        return fail(error);
      }
      return resultOf(() => Promise.resolve(handler(event, ...args)), fallbackMessage);
    });
  };

  handle(IPC.app.getInfo, () => services.appInfo);

  handle(IPC.documents.newDocument, async (event) => {
    const document = await services.files.create();
    sendDocumentChange(event.sender, { type: "created", document });
    return document;
  });
  handle(IPC.documents.open, async (event, request) => {
    const document = await services.files.open(request);
    sendDocumentChange(event.sender, { type: "opened", document });
    return document;
  });
  const save = async (event: IpcMainInvokeEvent, request: unknown, saveAs: boolean) => {
    assertRecord(request, "保存文稿参数");
    const documentId = assertIdentifier(request.id);
    const content = assertString(request.content, "文稿内容");
    const effectiveRequest = saveAs ? { ...request, saveAs: true } : request;
    const saved = await services.files.save(effectiveRequest);
    const document: MarkdownDocument = {
      id: documentId,
      path: saved.path,
      title: saved.title,
      content,
      lastSavedAt: saved.savedAt,
      recovered: false,
      revision: saved.revision,
    };
    sendDocumentChange(event.sender, { type: "saved", document });
    return saved;
  };
  handle(IPC.documents.save, (event, request) => save(event, request, false));
  handle(IPC.documents.saveAs, (event, request) => save(event, request, true));
  handle(IPC.documents.listRecent, () => services.files.recent());
  handle(IPC.documents.listRecoveries, () => services.files.recoveries());
  handle(IPC.documents.writeRecovery, (_event, request) => services.files.writeRecovery(request));
  handle(IPC.documents.discardRecovery, (_event, request) => services.files.discardRecovery(request));

  handle(IPC.settings.get, () => services.settings.get());
  handle(IPC.settings.update, (_event, request) => services.settings.update(request));
  handle(IPC.settings.setApiKey, (_event, provider, update) =>
    services.settings.setApiKey(provider as AiProviderKind, update as SecretUpdate));
  handle(IPC.settings.hasApiKey, (_event, provider) => services.settings.hasApiKey(provider));

  handle(IPC.ai.revise, (event, request) => {
    const sender = event.sender;
    return services.ai.start(sender.id, (streamEvent: AiStreamEvent) => {
      if (!sender.isDestroyed()) sender.send(IPC.ai.event, streamEvent);
    }, request);
  });
  handle(IPC.ai.cancel, (event, streamId) => services.ai.cancel(event.sender.id, streamId));

  handle(IPC.voice.selectModelDirectory, () => selectModelDirectory(services.getWindow));
  handle(IPC.voice.getPermission, () => services.microphone.getPermission());
  handle(IPC.voice.requestPermission, () => services.microphone.requestPermission());
  handle(IPC.voice.status, () => services.voice.getStatus());
  handle(IPC.voice.start, (event, request) => services.voice.start(request, event.sender));
  handle(IPC.voice.stop, (event, sessionId) => services.voice.stop(sessionId, event.sender));

  handle(IPC.window.toggleFullscreen, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window !== services.getWindow()) {
      throw new ServiceError("PERMISSION_DENIED", "无法控制此窗口");
    }
    const next = !window.isFullScreen();
    window.setFullScreen(next);
    return next;
  });
  handle(IPC.window.resolveClose, (event, request) => {
    assertRecord(request, "关窗响应");
    const resolution: WindowCloseResolution = {
      requestId: assertIdentifier(request.requestId, "关窗请求标识"),
      action: assertOneOf(request.action, "关窗操作", ["close", "cancel"] as const),
    };
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window !== services.getWindow()) {
      throw new ServiceError("PERMISSION_DENIED", "无法控制此窗口");
    }
    resolveWindowClose(window, resolution);
  });

  const audioHandler = (event: IpcMainEvent, sessionId: unknown, samples: unknown): void => {
    try {
      assertTrustedSender(event, services.getWindow());
      services.voice.pushAudio(sessionId, samples, event.sender);
    } catch (error) {
      if (!event.sender.isDestroyed()) {
        event.sender.send(IPC.voice.event, {
          type: "error",
          sessionId: typeof sessionId === "string" ? sessionId : null,
          error: toAppError(error, "无法处理语音数据"),
        });
      }
    }
  };
  ipcMain.on(IPC.voice.audio, audioHandler);

  return () => {
    for (const channel of channels) ipcMain.removeHandler(channel);
    ipcMain.removeListener(IPC.voice.audio, audioHandler);
  };
}

function assertTrustedSender(
  event: IpcMainInvokeEvent | IpcMainEvent,
  window: BrowserWindow | null,
): void {
  if (
    !window ||
    window.isDestroyed() ||
    event.sender.id !== window.webContents.id ||
    event.senderFrame !== event.sender.mainFrame ||
    !isTrustedAppUrl(event.senderFrame.url)
  ) {
    throw new ServiceError("PERMISSION_DENIED", "拒绝了不受信任页面的请求");
  }
}

function sendDocumentChange(sender: WebContents, event: DocumentChangeEvent): void {
  if (!sender.isDestroyed()) sender.send(IPC.documents.changed, event);
}
