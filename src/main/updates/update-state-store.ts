import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { atomicWriteFile } from "../atomic-file";
import { parseReleaseManifest, parseStableRelease } from "./parser";
import type { UpdateCache } from "./types";
import type { VerifiedArtifact } from "./artifact-downloader";

export interface PersistedUpdateState {
  version: 1;
  autoCheck: boolean;
  ignoredVersion: string;
  cache: UpdateCache;
  verifiedArtifact?: VerifiedArtifact;
}

export const DEFAULT_UPDATE_STATE: PersistedUpdateState = {
  version: 1,
  autoCheck: true,
  ignoredVersion: "",
  cache: { checkedAtMs: 0 },
};

export class UpdateStateStore {
  private readonly path: string;
  private mutation = Promise.resolve();

  constructor(userDataPath: string) {
    this.path = join(userDataPath, "update-state.json");
  }

  async read(): Promise<PersistedUpdateState> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.path, "utf8"));
      return parseState(raw);
    } catch {
      return structuredClone(DEFAULT_UPDATE_STATE);
    }
  }

  async write(state: PersistedUpdateState): Promise<void> {
    const snapshot = structuredClone(state);
    const operation = async (): Promise<void> => {
      await atomicWriteFile(this.path, JSON.stringify(snapshot, null, 2));
    };
    const next = this.mutation.then(operation, operation);
    this.mutation = next.catch(() => undefined);
    return next;
  }
}

function parseState(value: unknown): PersistedUpdateState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("invalid state");
  const input = value as Record<string, unknown>;
  if (input.version !== 1 || typeof input.autoCheck !== "boolean" || typeof input.ignoredVersion !== "string") {
    throw new Error("invalid state");
  }
  if (!/^(?:|\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.test(input.ignoredVersion)) throw new Error("invalid ignored version");
  if (typeof input.cache !== "object" || input.cache === null || Array.isArray(input.cache)) throw new Error("invalid cache");
  const cacheInput = input.cache as Record<string, unknown>;
  if (!Number.isSafeInteger(cacheInput.checkedAtMs) || (cacheInput.checkedAtMs as number) < 0) throw new Error("invalid checkedAt");
  const cache: UpdateCache = { checkedAtMs: cacheInput.checkedAtMs as number };
  if (typeof cacheInput.etag === "string" && cacheInput.etag.length <= 1024) cache.etag = cacheInput.etag;
  if (Number.isSafeInteger(cacheInput.rateLimitResetAtMs) && (cacheInput.rateLimitResetAtMs as number) >= 0) {
    cache.rateLimitResetAtMs = cacheInput.rateLimitResetAtMs as number;
  }
  if (cacheInput.release !== undefined || cacheInput.manifest !== undefined) {
    if (typeof cacheInput.release !== "object" || cacheInput.release === null || Array.isArray(cacheInput.release)) throw new Error("invalid release cache");
    const storedRelease = cacheInput.release as Record<string, unknown>;
    if (!Array.isArray(storedRelease.assets)) throw new Error("invalid release assets");
    const release = parseStableRelease({
      tag_name: storedRelease.tagName,
      html_url: storedRelease.releaseUrl,
      published_at: storedRelease.publishedAt,
      body: storedRelease.notes,
      draft: false,
      prerelease: false,
      assets: storedRelease.assets.map((candidate) => {
        if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) throw new Error("invalid release asset");
        const asset = candidate as Record<string, unknown>;
        return {
          name: asset.name,
          size: asset.size,
          browser_download_url: asset.downloadUrl,
          digest: asset.digest,
        };
      }),
    });
    cache.release = release;
    cache.manifest = parseReleaseManifest(cacheInput.manifest, release);
  }
  let verifiedArtifact: VerifiedArtifact | undefined;
  if (input.verifiedArtifact !== undefined) {
    if (typeof input.verifiedArtifact !== "object" || input.verifiedArtifact === null || Array.isArray(input.verifiedArtifact)) throw new Error("invalid verified artifact");
    const artifact = input.verifiedArtifact as Record<string, unknown>;
    if (
      typeof artifact.version !== "string" || typeof artifact.path !== "string" || typeof artifact.name !== "string" ||
      !Number.isSafeInteger(artifact.size) || (artifact.size as number) <= 0 ||
      typeof artifact.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(artifact.sha256) ||
      typeof artifact.verifiedAt !== "string" || !Number.isFinite(Date.parse(artifact.verifiedAt))
    ) throw new Error("invalid verified artifact");
    verifiedArtifact = artifact as unknown as VerifiedArtifact;
  }
  return { version: 1, autoCheck: input.autoCheck, ignoredVersion: input.ignoredVersion, cache, ...(verifiedArtifact ? { verifiedArtifact } : {}) };
}
