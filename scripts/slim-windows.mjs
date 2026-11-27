import fs from "node:fs";
import path from "node:path";

const root = "release/win-unpacked";
// Optional Electron files. Speech recognition uses the bundled WASM runtime,
// and the Chromium license file is not needed to run the desk.
for (const name of ["LICENSES.chromium.html", "dxcompiler.dll"]) {
  fs.rmSync(`${root}/${name}`, { force: true });
}

const updateConfig = path.join(root, "resources", "app-update.yml");
fs.mkdirSync(path.dirname(updateConfig), { recursive: true });
fs.writeFileSync(
  updateConfig,
  "provider: github\nowner: jamiepopp12\nrepo: grok-bot-ui\n",
);
