import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { safeStorage } from "electron";

import type {
  AiProviderKind,
  FocusMode,
  PublicSettings,
  SecretUpdate,
  ThemeMode,
  UpdateSettingsRequest,
} from "../shared/contracts";
import { atomicWriteFile } from "./atomic-file";
import { ServiceError } from "./errors";
import {
  assertBoolean,
  assertNumber,
  assertOneOf,
  assertRecord,
  assertServiceUrl,
  assertString,
  isPlainObject,
} from "./validation";

type StoredSettings = Omit<PublicSettings, "ai" | "updates"> & {
  ai: {
    activeProvider: AiProviderKind;
    openaiCompatible: Omit<PublicSettings["ai"]["openaiCompatible"], "apiKeyConfigured">;
    anthropic: Omit<PublicSettings["ai"]["anthropic"], "apiKeyConfigured">;
  };
  updates: { autoCheck: boolean };
};

interface StoredSecrets {
  version: 1;
  values: Partial<Record<AiProviderKind, string>>;
}

const PROVIDERS = ["openai-compatible", "anthropic"] as const;
const THEMES = ["system", "light", "dark"] as const;
const FOCUS_MODES = ["sentence", "paragraph", "off"] as const;

const DEFAULT_SETTINGS: StoredSettings = {
  version: 1,
  appearance: {
    theme: "system",
    fontFamily: "ui-serif",
    fontSize: 19,
    focusMode: "sentence",
    typewriterMode: false,
    inactiveOpacity: 0.3,
    typewriterPosition: 0.45,
  },
  ai: {
    activeProvider: "openai-compatible",
    openaiCompatible: { baseUrl: "https://api.openai.com/v1", model: "" },
    anthropic: { baseUrl: "https://api.anthropic.com", model: "" },
  },
  voice: { modelDirectory: "", sampleRate: 16_000 },
  updates: { autoCheck: true },
};

export class SettingsStore {
  private readonly settingsPath: string;
  private readonly secretsPath: string;
  private mutation = Promise.resolve();

  constructor(userDataPath: string) {
    this.settingsPath = join(userDataPath, "settings.json");
    this.secretsPath = join(userDataPath, "secrets.bin.json");
  }

  async get(): Promise<PublicSettings> {
    const [settings, secrets] = await Promise.all([this.readSettings(), this.readSecrets()]);
    return this.toPublic(settings, secrets);
  }

  async update(value: unknown): Promise<PublicSettings> {
    assertRecord(value, "设置");
    const request = value as unknown as UpdateSettingsRequest;
    let result!: PublicSettings;
    await this.enqueueMutation(async () => {
      const [current, secrets] = await Promise.all([this.readSettings(), this.readSecrets()]);
      const next = this.applyPublicUpdate(current, request);
      const nextSecrets = this.applySecretUpdates(secrets, request.apiKeys);
      await Promise.all([
        atomicWriteFile(this.settingsPath, JSON.stringify(next, null, 2)),
        nextSecrets === secrets
          ? Promise.resolve()
          : atomicWriteFile(this.secretsPath, JSON.stringify(nextSecrets)),
      ]);
      result = this.toPublic(next, nextSecrets);
    });
    return result;
  }

  async setApiKey(providerValue: unknown, updateValue: unknown): Promise<PublicSettings> {
    const provider = assertOneOf(providerValue, "模型服务", PROVIDERS);
    assertRecord(updateValue, "API Key 更新");
    const action = assertOneOf(updateValue.action, "API Key 操作", ["keep", "replace", "clear"] as const);
    const update: SecretUpdate =
      action === "replace"
        ? { action, value: assertString(updateValue.value, "API Key", { min: 1, max: 8192, trim: true }) }
        : { action };
    return this.update({ apiKeys: { [provider]: update } });
  }

  async hasApiKey(providerValue: unknown): Promise<boolean> {
    const provider = assertOneOf(providerValue, "模型服务", PROVIDERS);
    const secrets = await this.readSecrets();
    return typeof secrets.values[provider] === "string" && secrets.values[provider]!.length > 0;
  }

  async getApiKey(provider: AiProviderKind): Promise<string | null> {
    const encoded = (await this.readSecrets()).values[provider];
    if (!encoded) return null;
    if (!safeStorage.isEncryptionAvailable()) {
      throw new ServiceError("ENCRYPTION_UNAVAILABLE", "系统钥匙串当前不可用，无法读取 API Key");
    }
    try {
      return safeStorage.decryptString(Buffer.from(encoded, "base64"));
    } catch (error) {
      throw new ServiceError("SETTINGS_ERROR", "API Key 无法解密，请在设置中重新保存", { cause: error });
    }
  }

  private applyPublicUpdate(current: StoredSettings, request: UpdateSettingsRequest): StoredSettings {
    const next: StoredSettings = structuredClone(current);
    if (request.appearance !== undefined) {
      if (!isPlainObject(request.appearance)) throw new ServiceError("INVALID_ARGUMENT", "外观设置格式不正确");
      const appearance = request.appearance;
      if (appearance.theme !== undefined) next.appearance.theme = assertOneOf(appearance.theme, "主题", THEMES) as ThemeMode;
      if (appearance.fontFamily !== undefined) {
        next.appearance.fontFamily = assertString(appearance.fontFamily, "字体", { min: 1, max: 200, trim: true });
      }
      if (appearance.fontSize !== undefined) {
        next.appearance.fontSize = assertNumber(appearance.fontSize, "字号", { min: 12, max: 40 });
      }
      if (appearance.focusMode !== undefined) {
        next.appearance.focusMode = assertOneOf(appearance.focusMode, "聚焦范围", FOCUS_MODES) as FocusMode;
      }
      if (appearance.typewriterMode !== undefined) {
        next.appearance.typewriterMode = assertBoolean(appearance.typewriterMode, "打字机模式");
      }
      if (appearance.inactiveOpacity !== undefined) {
        next.appearance.inactiveOpacity = assertNumber(appearance.inactiveOpacity, "非聚焦透明度", { min: 0.15, max: 0.8 });
      }
      if (appearance.typewriterPosition !== undefined) {
        next.appearance.typewriterPosition = assertNumber(appearance.typewriterPosition, "打字机位置", { min: 0.2, max: 0.8 });
      }
    }

    if (request.ai !== undefined) {
      if (!isPlainObject(request.ai)) throw new ServiceError("INVALID_ARGUMENT", "AI 设置格式不正确");
      if (request.ai.activeProvider !== undefined) {
        next.ai.activeProvider = assertOneOf(request.ai.activeProvider, "模型服务", PROVIDERS);
      }
      this.updateProvider(next.ai.openaiCompatible, request.ai.openaiCompatible, "OpenAI-compatible");
      this.updateProvider(next.ai.anthropic, request.ai.anthropic, "Anthropic");
    }

    if (request.voice !== undefined) {
      if (!isPlainObject(request.voice)) throw new ServiceError("INVALID_ARGUMENT", "语音设置格式不正确");
      if (request.voice.modelDirectory !== undefined) {
        next.voice.modelDirectory = assertString(request.voice.modelDirectory, "语音模型目录", { max: 4096, trim: true });
      }
      if (request.voice.sampleRate !== undefined) {
        next.voice.sampleRate = assertNumber(request.voice.sampleRate, "采样率", { min: 8_000, max: 48_000, integer: true });
      }
    }
    if (request.updates !== undefined) {
      if (!isPlainObject(request.updates)) throw new ServiceError("INVALID_ARGUMENT", "更新设置格式不正确");
      if (request.updates.autoCheck !== undefined) {
        next.updates.autoCheck = assertBoolean(request.updates.autoCheck, "自动检查更新");
      }
    }
    return next;
  }

  private updateProvider(
    target: StoredSettings["ai"]["openaiCompatible"],
    update: unknown,
    label: string,
  ): void {
    if (update === undefined) return;
    if (!isPlainObject(update)) throw new ServiceError("INVALID_ARGUMENT", `${label} 设置格式不正确`);
    if (update.baseUrl !== undefined) target.baseUrl = assertServiceUrl(update.baseUrl, `${label} URL`);
    if (update.model !== undefined) target.model = assertString(update.model, `${label} 模型名称`, { max: 256, trim: true });
  }

  private applySecretUpdates(
    current: StoredSecrets,
    updates: UpdateSettingsRequest["apiKeys"],
  ): StoredSecrets {
    if (updates === undefined) return current;
    if (!isPlainObject(updates)) throw new ServiceError("INVALID_ARGUMENT", "API Key 设置格式不正确");
    const next: StoredSecrets = { version: 1, values: { ...current.values } };
    for (const provider of PROVIDERS) {
      const update = updates[provider];
      if (update === undefined) continue;
      if (!isPlainObject(update)) throw new ServiceError("INVALID_ARGUMENT", "API Key 更新格式不正确");
      const action = assertOneOf(update.action, "API Key 操作", ["keep", "replace", "clear"] as const);
      if (action === "keep") continue;
      if (action === "clear") {
        delete next.values[provider];
        continue;
      }
      const apiKey = assertString(
        "value" in update ? update.value : undefined,
        "API Key",
        { min: 1, max: 8192, trim: true },
      );
      if (!safeStorage.isEncryptionAvailable()) {
        throw new ServiceError("ENCRYPTION_UNAVAILABLE", "系统钥匙串当前不可用，API Key 未保存");
      }
      next.values[provider] = safeStorage.encryptString(apiKey).toString("base64");
    }
    return next;
  }

  private async readSettings(): Promise<StoredSettings> {
    try {
      const value: unknown = JSON.parse(await readFile(this.settingsPath, "utf8"));
      return this.parseStoredSettings(value);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return structuredClone(DEFAULT_SETTINGS);
      if (error instanceof SyntaxError || error instanceof ServiceError) return structuredClone(DEFAULT_SETTINGS);
      throw error;
    }
  }

  private parseStoredSettings(value: unknown): StoredSettings {
    assertRecord(value, "设置文件");
    const candidate = structuredClone(DEFAULT_SETTINGS);
    // Reuse the update validator so old setting files can omit newly added fields.
    return this.applyPublicUpdate(candidate, value as unknown as UpdateSettingsRequest);
  }

  private async readSecrets(): Promise<StoredSecrets> {
    try {
      const value: unknown = JSON.parse(await readFile(this.secretsPath, "utf8"));
      if (!isPlainObject(value) || !isPlainObject(value.values)) return { version: 1, values: {} };
      const values: StoredSecrets["values"] = {};
      for (const provider of PROVIDERS) {
        const encoded = value.values[provider];
        if (typeof encoded === "string" && encoded.length <= 32_768) values[provider] = encoded;
      }
      return { version: 1, values };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return { version: 1, values: {} };
      throw error;
    }
  }

  private toPublic(settings: StoredSettings, secrets: StoredSecrets): PublicSettings {
    return {
      ...structuredClone(settings),
      ai: {
        activeProvider: settings.ai.activeProvider,
        openaiCompatible: {
          ...settings.ai.openaiCompatible,
          apiKeyConfigured: Boolean(secrets.values["openai-compatible"]),
        },
        anthropic: {
          ...settings.ai.anthropic,
          apiKeyConfigured: Boolean(secrets.values.anthropic),
        },
      },
    };
  }

  private async enqueueMutation(operation: () => Promise<void>): Promise<void> {
    const next = this.mutation.then(operation, operation);
    this.mutation = next.catch(() => undefined);
    return next;
  }
}
