import type { AppError, ErrorCode, Result } from "../shared/contracts";

export class ServiceError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly details?: Record<string, string | number | boolean>;

  constructor(
    code: ErrorCode,
    message: string,
    options: { retryable?: boolean; details?: Record<string, string | number | boolean>; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "ServiceError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}

export function toAppError(error: unknown, fallbackMessage = "操作失败，请稍后重试"): AppError {
  if (error instanceof ServiceError) {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      ...(error.details ? { details: error.details } : {}),
    };
  }

  const nodeError = error as NodeJS.ErrnoException | undefined;
  if (nodeError?.code === "ENOENT") {
    return { code: "NOT_FOUND", message: "文件不存在或已被移动", retryable: false };
  }
  if (nodeError?.code === "EACCES" || nodeError?.code === "EPERM") {
    return { code: "PERMISSION_DENIED", message: "没有权限访问该文件", retryable: false };
  }

  return { code: "INTERNAL_ERROR", message: fallbackMessage, retryable: true };
}

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail<T = never>(error: unknown, fallbackMessage?: string): Result<T> {
  return { ok: false, error: toAppError(error, fallbackMessage) };
}

export async function resultOf<T>(operation: () => Promise<T>, fallbackMessage?: string): Promise<Result<T>> {
  try {
    return ok(await operation());
  } catch (error) {
    return fail(error, fallbackMessage);
  }
}

