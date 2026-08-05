#!/usr/bin/env node
import { generateRelease, verifyRelease } from "./release-contract.mjs";

const [command, ...args] = process.argv.slice(2);
const options = parseArgs(args);
options.packagePath ??= "package.json";

try {
  if (command === "generate") await generateRelease(options);
  else if (command === "verify") await verifyRelease(options);
  else throw new Error("用法：cli.mjs <generate|verify> --tag vX.Y.Z --input DIR --output DIR / --dir DIR");
  process.stdout.write(`${command} release contract: ok\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}

function parseArgs(args) {
  const result = {};
  const names = { "--input": "input", "--output": "output", "--dir": "dir", "--tag": "tag", "--package": "packagePath" };
  for (let index = 0; index < args.length; index += 2) {
    const key = names[args[index]];
    const value = args[index + 1];
    if (!key || !value) throw new Error(`未知或缺失 CLI 参数：${args[index] ?? ""}`);
    if (result[key] !== undefined) throw new Error(`重复 CLI 参数：${args[index]}`);
    result[key] = value;
  }
  return result;
}
