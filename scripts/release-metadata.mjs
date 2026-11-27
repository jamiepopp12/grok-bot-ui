import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { buildBlockMap } = require("app-builder-lib/out/targets/blockmap/blockmap.js");

const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const exe = path.resolve("release", `GrokBotUI-Setup-${version}.exe`);
const name = path.basename(exe);
const bytes = readFileSync(exe);
const sha512 = createHash("sha512").update(bytes).digest("base64");
const size = statSync(exe).size;
await buildBlockMap(exe, "gzip", `${exe}.blockmap`);
const yml = `version: ${version}
files:
  - url: ${name}
    sha512: ${sha512}
    size: ${size}
path: ${name}
sha512: ${sha512}
releaseDate: '${new Date().toISOString()}'
`;
writeFileSync(path.join(path.dirname(exe), "latest.yml"), yml);
console.log(`latest.yml ${name} ${size} bytes`);
