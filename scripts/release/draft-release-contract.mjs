const SHA256 = /^sha256:[0-9a-f]{64}$/;

export function verifyDraftRelease(value, { tag, version }) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Draft Release response must be an object");
  if (value.tagName !== tag) throw new Error(`Draft Release tag must be ${tag}`);
  if (value.isDraft !== true) throw new Error("Release must remain a draft");
  if (value.isPrerelease !== false) throw new Error("Draft Release must not be a prerelease");
  if (!Array.isArray(value.assets)) throw new Error("Draft Release assets must be an array");

  const expectedNames = [
    `anjing-scribe-${version}-macos-arm64.dmg`,
    `anjing-scribe-${version}-macos-arm64.dmg.sha256`,
    `anjing-scribe-${version}-macos-x64.dmg`,
    `anjing-scribe-${version}-macos-x64.dmg.sha256`,
    "release-manifest-v1.json",
  ].sort();
  const actualNames = value.assets.map((asset) => asset?.name).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    throw new Error(`Draft Release assets differ: ${JSON.stringify(actualNames)}`);
  }

  for (const asset of value.assets) {
    if (!Number.isSafeInteger(asset.size) || asset.size <= 0) throw new Error(`Draft asset ${asset.name} must be non-empty`);
    if (asset.state !== "uploaded") throw new Error(`Draft asset ${asset.name} is not uploaded`);
    if (typeof asset.digest !== "string" || !SHA256.test(asset.digest)) {
      throw new Error(`Draft asset ${asset.name} must have a GitHub SHA-256 digest`);
    }
  }
}
