import { readFile } from "node:fs/promises";

const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const packageLock = JSON.parse(await readFile(new URL("../package-lock.json", import.meta.url), "utf8"));
const nativeVersion = packageJson.optionalDependencies?.["sherpa-onnx-node"];

if (typeof nativeVersion !== "string" || !/^\d+\.\d+\.\d+$/.test(nativeVersion)) {
  throw new Error("sherpa-onnx-node must use an exact stable version");
}

for (const arch of ["arm64", "x64"]) {
  const name = `sherpa-onnx-darwin-${arch}`;
  const entry = packageLock.packages?.[`node_modules/${name}`];
  if (
    entry?.version !== nativeVersion ||
    entry?.optional !== true ||
    entry?.integrity?.startsWith("sha512-") !== true ||
    entry?.resolved?.includes(`/${name}/-/${name}-${nativeVersion}.tgz`) !== true ||
    JSON.stringify(entry?.os) !== JSON.stringify(["darwin"]) ||
    JSON.stringify(entry?.cpu) !== JSON.stringify([arch])
  ) {
    throw new Error(`package-lock.json is missing the verified ${name}@${nativeVersion} optional package`);
  }
}

process.stdout.write(`native lock ready: sherpa-onnx darwin arm64+x64 ${nativeVersion}\n`);
