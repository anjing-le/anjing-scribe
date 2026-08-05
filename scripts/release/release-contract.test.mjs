import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { generateRelease, verifyRelease } from "./release-contract.mjs";

const roots = [];

afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "scribe-release-"));
  roots.push(root);
  const packagePath = join(root, "package.json");
  const input = join(root, "input");
  const output = join(root, "output");
  await writeFile(packagePath, JSON.stringify({ version: "0.1.0" }));
  await import("node:fs/promises").then(({ mkdir }) => mkdir(input));
  await writeFile(join(input, "anjing-scribe-0.1.0-macos-arm64.dmg"), "arm64 dmg");
  await writeFile(join(input, "anjing-scribe-0.1.0-macos-x64.dmg"), "x64 dmg");
  return { root, packagePath, input, output, tag: "v0.1.0" };
}

describe("release contract tools", () => {
  it("generates deterministic names, checksums and a client-compatible manifest", async () => {
    const options = await fixture();
    const manifest = await generateRelease(options);
    expect(manifest).toMatchObject({
      schemaVersion: 1,
      version: "0.1.0",
      releaseUrl: "https://github.com/anjing-le/anjing-scribe/releases/tag/v0.1.0",
      artifacts: [
        { platform: "darwin", arch: "arm64", name: "anjing-scribe-0.1.0-macos-arm64.dmg" },
        { platform: "darwin", arch: "x64", name: "anjing-scribe-0.1.0-macos-x64.dmg" },
      ],
    });
    await expect(verifyRelease({ ...options, dir: options.output })).resolves.toEqual(manifest);
    const checksum = await readFile(join(options.output, "anjing-scribe-0.1.0-macos-arm64.dmg.sha256"), "utf8");
    expect(checksum).toMatch(/^[a-f0-9]{64}  anjing-scribe-0\.1\.0-macos-arm64\.dmg\n$/);
  });

  it("generates before a Draft has a GitHub published_at value", async () => {
    const options = await fixture();
    const manifest = await generateRelease(options);
    expect(manifest).not.toHaveProperty("publishedAt");
    await expect(verifyRelease({ ...options, dir: options.output })).resolves.toEqual(manifest);
  });

  it("detects tampered artifacts independently in verify mode", async () => {
    const options = await fixture();
    await generateRelease(options);
    await writeFile(join(options.output, "anjing-scribe-0.1.0-macos-arm64.dmg"), "tampered");
    await expect(verifyRelease({ ...options, dir: options.output })).rejects.toThrow("manifest 不一致");
  });

  it("rejects a missing architecture", async () => {
    const options = await fixture();
    await rm(join(options.input, "anjing-scribe-0.1.0-macos-x64.dmg"));
    await expect(generateRelease(options)).rejects.toThrow("文件集合不确定");
  });

  it("rejects tag and package version mismatch", async () => {
    const options = await fixture();
    await expect(generateRelease({ ...options, tag: "v0.1.1" })).rejects.toThrow("不一致");
  });

  it("rejects wrong or extra input names", async () => {
    const options = await fixture();
    await writeFile(join(options.input, "latest.dmg"), "ambiguous");
    await expect(generateRelease(options)).rejects.toThrow("文件集合不确定");
  });

  it("rejects symlink assets", async () => {
    const options = await fixture();
    const x64 = join(options.input, "anjing-scribe-0.1.0-macos-x64.dmg");
    await rm(x64);
    await symlink(join(options.input, "anjing-scribe-0.1.0-macos-arm64.dmg"), x64);
    await expect(generateRelease(options)).rejects.toThrow("符号链接");
  });

  it("never overwrites an existing output directory", async () => {
    const options = await fixture();
    await import("node:fs/promises").then(({ mkdir }) => mkdir(options.output));
    await writeFile(join(options.output, "sentinel"), "keep");
    await expect(generateRelease(options)).rejects.toThrow("拒绝覆盖");
    await expect(readFile(join(options.output, "sentinel"), "utf8")).resolves.toBe("keep");
  });

  it("verify rejects unknown files and altered manifest URLs", async () => {
    const options = await fixture();
    await generateRelease(options);
    await writeFile(join(options.output, "extra.txt"), "uncertain");
    await expect(verifyRelease({ ...options, dir: options.output })).rejects.toThrow("文件集合不确定");
    await rm(join(options.output, "extra.txt"));
    const manifestPath = join(options.output, "release-manifest-v1.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    manifest.artifacts[0].downloadUrl = "https://evil.example/file";
    await writeFile(manifestPath, JSON.stringify(manifest));
    await expect(verifyRelease({ ...options, dir: options.output })).rejects.toThrow("manifest 不一致");
  });

  it("verify rejects symlinked checksum or manifest files", async () => {
    const options = await fixture();
    await generateRelease(options);
    const checksum = join(options.output, "anjing-scribe-0.1.0-macos-arm64.dmg.sha256");
    await rm(checksum);
    await symlink(join(options.output, "anjing-scribe-0.1.0-macos-x64.dmg.sha256"), checksum);
    await expect(verifyRelease({ ...options, dir: options.output })).rejects.toThrow("符号链接");
  });

  it("rejects an input lstat-to-open symlink exchange without reading outside or publishing output", async () => {
    const options = await fixture();
    const input = join(options.input, "anjing-scribe-0.1.0-macos-arm64.dmg");
    const outside = join(options.root, "outside-secret.dmg");
    await writeFile(outside, "outside secret must not be copied");
    let exchanged = false;
    await expect(generateRelease({
      ...options,
      beforeSecureOpen: async (path) => {
        if (!exchanged && path === input) {
          exchanged = true;
          await rm(input);
          await symlink(outside, input);
        }
      },
    })).rejects.toThrow("无法安全打开");
    await expect(readFile(outside, "utf8")).resolves.toBe("outside secret must not be copied");
    await expect(readFile(options.output)).rejects.toBeTruthy();
  });

  it("verify rejects a manifest lstat-to-open exchange", async () => {
    const options = await fixture();
    await generateRelease(options);
    const manifestPath = join(options.output, "release-manifest-v1.json");
    const outside = join(options.root, "outside-manifest.json");
    await writeFile(outside, JSON.stringify({ schemaVersion: 1 }));
    let exchanged = false;
    await expect(verifyRelease({
      ...options,
      dir: options.output,
      beforeSecureOpen: async (path) => {
        if (!exchanged && path === manifestPath) {
          exchanged = true;
          await rm(manifestPath);
          await symlink(outside, manifestPath);
        }
      },
    })).rejects.toThrow("无法安全打开");
    await expect(readFile(outside, "utf8")).resolves.toBe(JSON.stringify({ schemaVersion: 1 }));
  });
});
