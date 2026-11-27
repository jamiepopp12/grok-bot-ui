import fs from "node:fs";

const root = "release/win-unpacked";
// Optional Electron files. Speech recognition uses the bundled WASM runtime,
// and the Chromium license file is not needed to run the desk.
for (const name of ["LICENSES.chromium.html", "dxcompiler.dll"]) {
  fs.rmSync(`${root}/${name}`, { force: true });
}
