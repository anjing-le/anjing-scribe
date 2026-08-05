import { verifyDraftRelease } from "./draft-release-contract.mjs";

const args = parseArgs(process.argv.slice(2));
let input = "";
for await (const chunk of process.stdin) {
  input += chunk;
  if (input.length > 1024 * 1024) throw new Error("Draft Release response is too large");
}
verifyDraftRelease(JSON.parse(input), args);
process.stdout.write(`draft release ${args.tag}: verified\n`);

function parseArgs(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if ((key !== "--tag" && key !== "--version") || typeof value !== "string") throw new Error("Expected --tag and --version");
    values[key.slice(2)] = value;
  }
  if (!/^v\d+\.\d+\.\d+$/.test(values.tag) || !/^\d+\.\d+\.\d+$/.test(values.version) || values.tag !== `v${values.version}`) {
    throw new Error("Tag and version must be matching stable SemVer values");
  }
  return values;
}
