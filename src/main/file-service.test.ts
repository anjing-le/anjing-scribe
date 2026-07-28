import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  BrowserWindow: class BrowserWindow {},
  dialog: {
    showOpenDialog: vi.fn(),
    showSaveDialog: vi.fn(),
  },
}));

import { FileService } from "./file-service";

describe("FileService persistence", () => {
  let userDataPath: string;
  let service: FileService;

  beforeEach(async () => {
    userDataPath = await mkdtemp(join(tmpdir(), "anjing-scribe-files-"));
    service = new FileService(userDataPath, () => null);
  });

  afterEach(async () => {
    await rm(userDataPath, { recursive: true, force: true });
  });

  it("returns a content revision when opening a document", async () => {
    const path = join(userDataPath, "revision.md");
    const content = "第一段。\n\nA mixed-language paragraph.";
    await writeFile(path, content, "utf8");

    const document = await service.open({ path });

    expect(document.revision).toMatchObject({
      size: Buffer.byteLength(content, "utf8"),
      sha256: createHash("sha256").update(content).digest("hex"),
    });
    expect(document.revision?.modifiedAtMs).toEqual(expect.any(Number));
  });

  it("keeps document I/O working when recent-file metadata fails and later recovers", async () => {
    const firstPath = join(userDataPath, "first.md");
    const secondPath = join(userDataPath, "second.md");
    const recentMetadataPath = join(userDataPath, "recent-files.json");
    await Promise.all([
      writeFile(firstPath, "first", "utf8"),
      writeFile(secondPath, "second", "utf8"),
      mkdir(recentMetadataPath),
    ]);

    await expect(service.open({ path: firstPath })).resolves.toMatchObject({ content: "first" });

    await rm(recentMetadataPath, { recursive: true });
    await expect(service.open({ path: secondPath })).resolves.toMatchObject({ content: "second" });
    await expect(service.recent()).resolves.toEqual([
      expect.objectContaining({ path: secondPath, missing: false }),
    ]);
  });

  it("rejects a stale conditional save without overwriting an external edit", async () => {
    const path = join(userDataPath, "conflict.md");
    await writeFile(path, "disk version 1", "utf8");
    const document = await service.open({ path });
    await writeFile(path, "an external editor changed this", "utf8");

    await expect(service.save({
      id: document.id,
      path,
      content: "my unsaved edit",
      expectedRevision: document.revision,
      recoveryEpoch: 0,
    })).rejects.toMatchObject({
      code: "FILE_CONFLICT",
      details: { path },
    });

    await expect(readFile(path, "utf8")).resolves.toBe("an external editor changed this");
  });

  it("allows an explicit overwrite after an external edit", async () => {
    const path = join(userDataPath, "overwrite.md");
    await writeFile(path, "disk version 1", "utf8");
    const document = await service.open({ path });
    await writeFile(path, "an external editor changed this", "utf8");

    const result = await service.save({
      id: document.id,
      path,
      content: "the writer chose to overwrite",
      expectedRevision: document.revision,
      overwrite: true,
      recoveryEpoch: 1,
    });

    await expect(readFile(path, "utf8")).resolves.toBe("the writer chose to overwrite");
    expect(result.revision).toMatchObject({
      size: Buffer.byteLength("the writer chose to overwrite", "utf8"),
      sha256: createHash("sha256").update("the writer chose to overwrite").digest("hex"),
    });
  });

  it("does not let an old recovery write revive a discarded snapshot", async () => {
    const id = "discarded-draft";
    const recoveryPath = join(userDataPath, "recovery", `${id}.json`);
    const oldWrite = service.writeRecovery({
      id,
      path: null,
      title: "旧恢复稿",
      content: "this write may still be in flight",
      revision: null,
      recoveryEpoch: 0,
    });
    const discard = service.discardRecovery({ id, recoveryEpoch: 1 });

    await Promise.all([oldWrite, discard]);
    await service.writeRecovery({
      id,
      path: null,
      title: "迟到的旧恢复稿",
      content: "this stale request arrived after discard",
      revision: null,
      recoveryEpoch: 0,
    });

    await expect(readFile(recoveryPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    expect(await service.recoveries()).toHaveLength(0);
  });

  it("does not let an old recovery write revive a snapshot removed by save", async () => {
    const path = join(userDataPath, "saved-draft.md");
    await writeFile(path, "saved baseline", "utf8");
    const document = await service.open({ path });
    const recoveryPath = join(userDataPath, "recovery", `${document.id}.json`);

    await service.writeRecovery({
      id: document.id,
      path,
      title: document.title,
      content: "unsaved recovery",
      revision: document.revision,
      recoveryEpoch: 0,
    });
    await service.save({
      id: document.id,
      path,
      content: "saved content",
      expectedRevision: document.revision,
      recoveryEpoch: 1,
    });
    await service.writeRecovery({
      id: document.id,
      path,
      title: document.title,
      content: "late stale recovery",
      revision: document.revision,
      recoveryEpoch: 0,
    });

    await expect(readFile(recoveryPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    expect(await service.recoveries()).toHaveLength(0);
  });
});
