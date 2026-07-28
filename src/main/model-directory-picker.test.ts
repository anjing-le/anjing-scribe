import type { BrowserWindow } from "electron";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  dialog: { showOpenDialog: vi.fn() },
}));

import { selectModelDirectory } from "./model-directory-picker";
import type { ShowDirectoryDialog } from "./model-directory-picker";

describe("selectModelDirectory", () => {
  it("opens a directory-only native dialog and returns a validated absolute path", async () => {
    const showDialog = vi.fn<ShowDirectoryDialog>().mockResolvedValue({
      canceled: false,
      filePaths: ["/Users/writer/models/paraformer"],
    });

    await expect(selectModelDirectory(() => null, showDialog)).resolves.toBe(
      "/Users/writer/models/paraformer",
    );
    expect(showDialog).toHaveBeenCalledWith(null, {
      title: "选择本地语音模型目录",
      buttonLabel: "选择模型目录",
      properties: ["openDirectory"],
    });
  });

  it("treats cancellation as a successful empty selection", async () => {
    const window = {} as BrowserWindow;
    const showDialog = vi.fn<ShowDirectoryDialog>().mockResolvedValue({
      canceled: true,
      filePaths: ["/Users/writer/models/unchanged"],
    });

    await expect(selectModelDirectory(() => window, showDialog)).resolves.toBeNull();
  });

  it("does not return an untrusted relative path", async () => {
    const showDialog = vi.fn<ShowDirectoryDialog>().mockResolvedValue({
      canceled: false,
      filePaths: ["models/paraformer"],
    });

    await expect(selectModelDirectory(() => null, showDialog)).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
  });
});
