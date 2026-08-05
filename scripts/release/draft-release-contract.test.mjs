import { describe, expect, it } from "vitest";
import { verifyDraftRelease } from "./draft-release-contract.mjs";

const options = { tag: "v0.1.1", version: "0.1.1" };

function release(overrides = {}) {
  const names = [
    "anjing-scribe-0.1.1-macos-arm64.dmg",
    "anjing-scribe-0.1.1-macos-arm64.dmg.sha256",
    "anjing-scribe-0.1.1-macos-x64.dmg",
    "anjing-scribe-0.1.1-macos-x64.dmg.sha256",
    "release-manifest-v1.json",
  ];
  return {
    tagName: options.tag,
    isDraft: true,
    isPrerelease: false,
    assets: names.map((name) => ({ name, size: 100, state: "uploaded", digest: `sha256:${"a".repeat(64)}` })),
    ...overrides,
  };
}

describe("Draft Release contract", () => {
  it("accepts an exact complete draft", () => {
    expect(() => verifyDraftRelease(release(), options)).not.toThrow();
  });

  it.each([
    ["wrong tag", { tagName: "v0.1.2" }],
    ["published release", { isDraft: false }],
    ["prerelease", { isPrerelease: true }],
  ])("rejects %s", (_label, overrides) => {
    expect(() => verifyDraftRelease(release(overrides), options)).toThrow();
  });

  it("rejects missing, extra, duplicate, or renamed assets", () => {
    const exact = release();
    for (const assets of [
      exact.assets.slice(1),
      [...exact.assets, { ...exact.assets[0], name: "extra.dmg" }],
      [...exact.assets.slice(1), exact.assets[1]],
      exact.assets.map((asset, index) => (index === 0 ? { ...asset, name: "renamed.dmg" } : asset)),
    ]) {
      expect(() => verifyDraftRelease(release({ assets }), options)).toThrow(/assets differ/);
    }
  });

  it.each([
    ["empty", { size: 0 }],
    ["pending", { state: "new" }],
    ["missing digest", { digest: null }],
    ["invalid digest", { digest: "sha256:abc" }],
  ])("rejects an asset that is %s", (_label, override) => {
    const assets = release().assets.map((asset, index) => (index === 0 ? { ...asset, ...override } : asset));
    expect(() => verifyDraftRelease(release({ assets }), options)).toThrow();
  });
});
