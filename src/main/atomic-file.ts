import { constants } from "node:fs";
import { access, mkdir, open, rename, stat, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

export async function atomicWriteFile(targetPath: string, contents: string | Uint8Array): Promise<void> {
  const parent = dirname(targetPath);
  await mkdir(parent, { recursive: true });

  let mode = 0o600;
  try {
    mode = (await stat(targetPath)).mode & 0o777;
  } catch {
    // A new file intentionally starts private; the user can change permissions later.
  }

  const temporaryPath = join(parent, `.${basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporaryPath, "wx", mode);
    await handle.writeFile(contents);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporaryPath, targetPath);

    // Best-effort directory sync makes the rename durable after a sudden power loss.
    try {
      const directory = await open(parent, constants.O_RDONLY);
      await directory.sync();
      await directory.close();
    } catch {
      // Some filesystems do not permit syncing a directory.
    }
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

