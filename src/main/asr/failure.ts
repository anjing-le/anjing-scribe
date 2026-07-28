import type { AsrWorkerErrorCode } from "./protocol";

export class WorkerFailure extends Error {
  constructor(
    readonly code: AsrWorkerErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "WorkerFailure";
  }
}
