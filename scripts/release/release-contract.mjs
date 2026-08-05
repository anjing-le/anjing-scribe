import { createHash, randomUUID } from "node:crypto";
import { constants, createWriteStream } from "node:fs";
import { lstat, mkdir, open, readFile, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

const OWNER = "anjing-le";
const REPO = "anjing-scribe";
const ARCHES = ["arm64", "x64"];
const MANIFEST = "release-manifest-v1.json";

export async function generateRelease(options) {
  const contract = await loadContract(options);
  const input = resolve(options.input);
  const output = resolve(options.output);
  if (input === output) throw new Error("输入目录与输出目录必须分离");
  await assertExactDirectory(input, contract.dmgNames);
  await assertOutputAbsent(output);

  const staging = join(dirname(output), `.${basename(output)}.${process.pid}.${randomUUID()}.staging`);
  await mkdir(staging, { recursive: false, mode: 0o700 });
  try {
    const artifacts = [];
    for (const arch of ARCHES) {
      const name = dmgName(contract.version, arch);
      const source = join(input, name);
      const destination = join(staging, name);
      const { size, sha256 } = await copyAndHashSecure(source, destination, name, options.beforeSecureOpen);
      if (size <= 0) throw new Error(`${name} 不能为空`);
      await writeExclusive(join(staging, `${name}.sha256`), `${sha256}  ${name}\n`);
      artifacts.push({
        platform: "darwin",
        arch,
        name,
        size,
        sha256,
        downloadUrl: downloadUrl(contract.tag, name),
      });
    }
    const manifest = {
      schemaVersion: 1,
      version: contract.version,
      releaseUrl: releaseUrl(contract.tag),
      artifacts,
    };
    await writeExclusive(join(staging, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
    await verifyRelease({ ...options, dir: staging });
    await rename(staging, output);
    return manifest;
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

export async function verifyRelease(options) {
  const contract = await loadContract(options);
  const directory = resolve(options.dir ?? options.output);
  const expected = [
    ...contract.dmgNames,
    ...contract.dmgNames.map((name) => `${name}.sha256`),
    MANIFEST,
  ];
  await assertExactDirectory(directory, expected);
  const raw = JSON.parse((await readSecure(join(directory, MANIFEST), MANIFEST, options.beforeSecureOpen)).toString("utf8"));
  assertExactKeys(raw, ["schemaVersion", "version", "releaseUrl", "artifacts"], "manifest");
  if (
    raw.schemaVersion !== 1 || raw.version !== contract.version ||
    raw.releaseUrl !== releaseUrl(contract.tag) || !Array.isArray(raw.artifacts) || raw.artifacts.length !== 2
  ) throw new Error("manifest 顶层契约不匹配");

  const seen = new Set();
  for (const arch of ARCHES) {
    const name = dmgName(contract.version, arch);
    const artifact = raw.artifacts.find((candidate) => candidate?.arch === arch);
    if (!artifact || seen.has(artifact.arch)) throw new Error(`manifest 缺少或重复 ${arch} 资产`);
    seen.add(artifact.arch);
    assertExactKeys(artifact, ["platform", "arch", "name", "size", "sha256", "downloadUrl"], `${arch} artifact`);
    const actual = await hashFileSecure(join(directory, name), name, options.beforeSecureOpen);
    if (
      artifact.platform !== "darwin" || artifact.name !== name || artifact.size !== actual.size ||
      artifact.sha256 !== actual.sha256 || artifact.downloadUrl !== downloadUrl(contract.tag, name)
    ) throw new Error(`${name} 与 manifest 不一致`);
    const checksum = (await readSecure(join(directory, `${name}.sha256`), `${name}.sha256`, options.beforeSecureOpen)).toString("utf8");
    if (checksum !== `${actual.sha256}  ${name}\n`) throw new Error(`${name}.sha256 不匹配`);
  }
  return raw;
}

async function loadContract(options) {
  if (!options?.packagePath || !options?.tag) {
    throw new Error("必须提供 packagePath 和 tag");
  }
  const packageJson = JSON.parse(await readFile(resolve(options.packagePath), "utf8"));
  const version = packageJson.version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error("package version 必须是稳定 X.Y.Z");
  if (options.tag !== `v${version}`) throw new Error(`tag ${options.tag} 与 package version ${version} 不一致`);
  return { version, tag: options.tag, dmgNames: ARCHES.map((arch) => dmgName(version, arch)) };
}

async function assertExactDirectory(directory, expectedNames) {
  const metadata = await lstat(directory);
  if (metadata.isSymbolicLink() || !metadata.isDirectory()) throw new Error(`${directory} 必须是真实目录`);
  const actual = (await readdir(directory)).sort();
  const expected = [...expectedNames].sort();
  if (actual.length !== expected.length || actual.some((name, index) => name !== expected[index])) {
    throw new Error(`${directory} 文件集合不确定；只允许：${expected.join(", ")}`);
  }
}

async function assertOutputAbsent(output) {
  try {
    await lstat(output);
    throw new Error(`输出目录已存在，拒绝覆盖：${output}`);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await mkdir(dirname(output), { recursive: true });
}

async function hashFileSecure(path, label, beforeSecureOpen) {
  const { handle, opened } = await openSecure(path, label, beforeSecureOpen);
  const hash = createHash("sha256");
  let size = 0;
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    while (size < opened.size) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, opened.size - size), size);
      if (bytesRead === 0) break;
      size += bytesRead;
      hash.update(buffer.subarray(0, bytesRead));
    }
    await assertSameOpenedFile(handle, opened, label);
  } finally {
    await handle.close();
  }
  if (size !== opened.size) throw new Error(`${label} 读取长度发生变化`);
  return { size, sha256: hash.digest("hex") };
}

async function copyAndHashSecure(source, destination, label, beforeSecureOpen) {
  const { handle: input, opened } = await openSecure(source, label, beforeSecureOpen);
  let output;
  const hash = createHash("sha256");
  let size = 0;
  try {
    output = await open(destination, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    while (size < opened.size) {
      const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, opened.size - size), size);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      let written = 0;
      while (written < bytesRead) {
        const result = await output.write(buffer, written, bytesRead - written, null);
        if (result.bytesWritten <= 0) throw new Error(`${label} 输出短写失败`);
        written += result.bytesWritten;
      }
      size += bytesRead;
    }
    await assertSameOpenedFile(input, opened, label);
    if (size !== opened.size) throw new Error(`${label} 读取长度发生变化`);
    await output.sync();
    const outputMetadata = await output.stat();
    if (!outputMetadata.isFile() || outputMetadata.size !== size) throw new Error(`${label} 输出大小不一致`);
  } finally {
    await input.close();
    await output?.close();
  }
  return { size, sha256: hash.digest("hex") };
}

async function readSecure(path, label, beforeSecureOpen) {
  const { handle, opened } = await openSecure(path, label, beforeSecureOpen);
  try {
    const contents = await handle.readFile();
    await assertSameOpenedFile(handle, opened, label);
    if (contents.length !== opened.size) throw new Error(`${label} 读取长度发生变化`);
    return contents;
  } finally {
    await handle.close();
  }
}

async function openSecure(path, label, beforeSecureOpen) {
  const before = await lstat(path);
  if (before.isSymbolicLink() || !before.isFile()) throw new Error(`${label} 必须是非符号链接普通文件`);
  await beforeSecureOpen?.(path);
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    throw new Error(`${label} 无法安全打开`, { cause: error });
  }
  let opened;
  try {
    opened = await handle.stat();
  } catch (error) {
    await handle.close();
    throw error;
  }
  if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) {
    await handle.close();
    throw new Error(`${label} 在检查与打开之间被替换`);
  }
  return { handle, opened: { dev: opened.dev, ino: opened.ino, size: opened.size } };
}

async function assertSameOpenedFile(handle, expected, label) {
  const after = await handle.stat();
  if (!after.isFile() || after.dev !== expected.dev || after.ino !== expected.ino || after.size !== expected.size) {
    throw new Error(`${label} 在读取期间发生变化`);
  }
}

async function writeExclusive(path, contents) {
  await pipeline(
    async function* () { yield Buffer.from(contents); }(),
    createWriteStream(path, { flags: "wx", mode: 0o600 }),
  );
}

function assertExactKeys(value, keys, label) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} 格式不正确`);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new Error(`${label} 包含未知或缺失字段`);
}

function dmgName(version, arch) {
  return `anjing-scribe-${version}-macos-${arch}.dmg`;
}

function releaseUrl(tag) {
  return `https://github.com/${OWNER}/${REPO}/releases/tag/${tag}`;
}

function downloadUrl(tag, name) {
  return `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/${name}`;
}
