import { isAbsolute, normalize, resolve } from "node:path";

import { ServiceError } from "./errors";

export function assertRecord(value: unknown, name: string): asserts value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 格式不正确`);
  }
}

export function assertString(
  value: unknown,
  name: string,
  options: { min?: number; max?: number; trim?: boolean } = {},
): string {
  if (typeof value !== "string") {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 必须是文本`);
  }
  const result = options.trim ? value.trim() : value;
  const min = options.min ?? 0;
  const max = options.max ?? Number.POSITIVE_INFINITY;
  if (result.length < min || result.length > max) {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 长度必须在 ${min} 到 ${max} 个字符之间`);
  }
  return result;
}

export function assertNumber(
  value: unknown,
  name: string,
  options: { min: number; max: number; integer?: boolean },
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 必须是数字`);
  }
  if (value < options.min || value > options.max || (options.integer && !Number.isInteger(value))) {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 必须在 ${options.min} 到 ${options.max} 之间`);
  }
  return value;
}

export function assertBoolean(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 必须是布尔值`);
  }
  return value;
}

export function assertOneOf<T extends string>(value: unknown, name: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 不是支持的值`);
  }
  return value as T;
}

export function assertAbsolutePath(value: unknown, name = "文件路径"): string {
  const candidate = assertString(value, name, { min: 1, max: 4096 });
  if (!isAbsolute(candidate) || candidate.includes("\0")) {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 必须是有效的绝对路径`);
  }
  const normalized = normalize(candidate);
  if (resolve(normalized) !== normalized) {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 格式不正确`);
  }
  return normalized;
}

export function assertIdentifier(value: unknown, name = "文稿标识"): string {
  const identifier = assertString(value, name, { min: 1, max: 128, trim: true });
  if (!/^[a-zA-Z0-9_-]+$/.test(identifier)) {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 格式不正确`);
  }
  return identifier;
}

export function assertServiceUrl(value: unknown, name: string): string {
  const raw = assertString(value, name, { min: 1, max: 2048, trim: true });
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 不是有效的网址`);
  }

  const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 必须使用 HTTPS；本机服务可使用 HTTP`);
  }
  if (url.username || url.password) {
    throw new ServiceError("INVALID_ARGUMENT", `${name} 不能包含用户名或密码`);
  }
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

