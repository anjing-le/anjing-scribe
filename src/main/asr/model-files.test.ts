import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { resolveParaformerFilesFromList } from "./model-files";

describe("resolveParaformerFilesFromList", () => {
  it("selects encoder, decoder and tokens from one model folder", () => {
    const root = "/models/paraformer";
    expect(resolveParaformerFilesFromList(root, [
      join(root, "encoder.onnx"),
      join(root, "encoder.int8.onnx"),
      join(root, "decoder.onnx"),
      join(root, "decoder.int8.onnx"),
      join(root, "tokens.txt"),
    ])).toEqual({
      encoder: join(root, "encoder.int8.onnx"),
      decoder: join(root, "decoder.int8.onnx"),
      tokens: join(root, "tokens.txt"),
    });
  });

  it("never mixes an encoder, decoder and tokens from sibling folders", () => {
    const root = "/models";
    expect(() => resolveParaformerFilesFromList(root, [
      join(root, "a", "encoder.onnx"),
      join(root, "b", "decoder.onnx"),
      join(root, "b", "tokens.txt"),
    ])).toThrow(/同一文件夹/);
  });

  it("rejects an ambiguous parent containing multiple complete models", () => {
    const root = "/models";
    expect(() => resolveParaformerFilesFromList(root, [
      join(root, "zh-en", "encoder.onnx"),
      join(root, "zh-en", "decoder.onnx"),
      join(root, "zh-en", "tokens.txt"),
      join(root, "zh", "encoder.onnx"),
      join(root, "zh", "decoder.onnx"),
      join(root, "zh", "tokens.txt"),
    ])).toThrow(/多个完整语音模型.*zh.*zh-en/);
  });
});
