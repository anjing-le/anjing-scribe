import { dialog } from "electron";
import type { BrowserWindow, OpenDialogOptions, OpenDialogReturnValue } from "electron";

import { assertAbsolutePath } from "./validation";

export type ShowDirectoryDialog = (
  window: BrowserWindow | null,
  options: OpenDialogOptions,
) => Promise<OpenDialogReturnValue>;

const showNativeDirectoryDialog: ShowDirectoryDialog = (window, options) => {
  if (window && !window.isDestroyed()) return dialog.showOpenDialog(window, options);
  return dialog.showOpenDialog(options);
};

export async function selectModelDirectory(
  getWindow: () => BrowserWindow | null,
  showDialog: ShowDirectoryDialog = showNativeDirectoryDialog,
): Promise<string | null> {
  const selection = await showDialog(getWindow(), {
    title: "选择本地语音模型目录",
    buttonLabel: "选择模型目录",
    properties: ["openDirectory"],
  });
  const selectedPath = selection.filePaths[0];
  if (selection.canceled || selectedPath === undefined) return null;
  return assertAbsolutePath(selectedPath, "语音模型目录");
}
