export type AsrWorkerErrorCode =
  | "NATIVE_PACKAGE_MISSING"
  | "MODEL_MISSING"
  | "INITIALIZATION_FAILED"
  | "RECOGNITION_FAILED";

export type MainToAsrWorkerMessage =
  | {
      type: "initialize";
      sessionId: string;
      modelDirectory: string;
      sampleRate: number;
    }
  | { type: "audio"; sessionId: string; samples: ArrayBuffer }
  | { type: "stop"; sessionId: string };

export type AsrWorkerToMainMessage =
  | { type: "ready"; sessionId: string; sampleRate: number }
  | { type: "partial"; sessionId: string; text: string }
  | { type: "final"; sessionId: string; text: string }
  | { type: "stopped"; sessionId: string }
  | {
      type: "error";
      sessionId: string | null;
      code: AsrWorkerErrorCode;
      message: string;
    };
