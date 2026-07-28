import { readdir, stat } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";

import { WorkerFailure } from "./failure";

export interface ParaformerFiles {
  encoder: string;
  decoder: string;
  tokens: string;
}

async function listModelFiles(directory: string, depth = 0): Promise<string[]> {
  if (depth > 2) return [];
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries.slice(0, 256)) {
    const path = join(directory, entry.name);
    if (entry.isFile()) files.push(path);
    else if (entry.isDirectory()) files.push(...(await listModelFiles(path, depth + 1)));
  }
  return files;
}

function preferModel(left: string, right: string): number {
  const score = (path: string): number => {
    const name = basename(path).toLowerCase();
    return (name.includes("int8") ? 4 : 0)
      + (name.startsWith("encoder-") || name.startsWith("decoder-") ? 2 : 0);
  };
  return score(right) - score(left) || left.localeCompare(right);
}

/**
 * Resolve a model triplet without ever combining files from sibling folders.
 * A parent containing multiple complete models is deliberately rejected so the
 * writer has to choose the exact model folder instead of getting an arbitrary one.
 */
export function resolveParaformerFilesFromList(
  modelDirectory: string,
  files: readonly string[],
): ParaformerFiles {
  const filesByDirectory = new Map<string, string[]>();
  for (const file of files) {
    const parent = dirname(file);
    const group = filesByDirectory.get(parent) ?? [];
    group.push(file);
    filesByDirectory.set(parent, group);
  }

  const candidates: Array<ParaformerFiles & { directory: string }> = [];
  for (const [directory, directoryFiles] of filesByDirectory) {
    const onnxFiles = directoryFiles.filter((path) => path.toLowerCase().endsWith(".onnx"));
    const encoder = onnxFiles
      .filter((path) => basename(path).toLowerCase().includes("encoder"))
      .sort(preferModel)[0];
    const decoder = onnxFiles
      .filter((path) => basename(path).toLowerCase().includes("decoder"))
      .sort(preferModel)[0];
    const tokens = directoryFiles.find(
      (path) => basename(path).toLowerCase() === "tokens.txt",
    );
    if (encoder && decoder && tokens) {
      candidates.push({ directory, encoder, decoder, tokens });
    }
  }

  if (candidates.length === 0) {
    throw new WorkerFailure(
      "MODEL_MISSING",
      "模型目录需要在同一文件夹内包含 Paraformer streaming 的 encoder、decoder 和 tokens.txt",
    );
  }
  if (candidates.length > 1) {
    const folders = candidates
      .map(({ directory }) => relative(modelDirectory, directory) || ".")
      .sort()
      .join("、");
    throw new WorkerFailure(
      "MODEL_MISSING",
      `所选目录包含多个完整语音模型（${folders}），请选择其中一个具体模型文件夹`,
    );
  }

  const { encoder, decoder, tokens } = candidates[0]!;
  return { encoder, decoder, tokens };
}

export async function resolveParaformerFiles(modelDirectory: string): Promise<ParaformerFiles> {
  let modelStat;
  try {
    modelStat = await stat(modelDirectory);
  } catch {
    throw new WorkerFailure("MODEL_MISSING", "找不到本地语音模型目录，请在设置中重新选择");
  }
  if (!modelStat.isDirectory()) {
    throw new WorkerFailure("MODEL_MISSING", "语音模型路径不是文件夹");
  }

  return resolveParaformerFilesFromList(modelDirectory, await listModelFiles(modelDirectory));
}
