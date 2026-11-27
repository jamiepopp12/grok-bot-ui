import * as esbuild from "esbuild";

await esbuild.build({
  entryPoints: ["src/main/main.ts"],
  outfile: "dist-electron/main.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["electron"],
  sourcemap: true,
  target: "node22",
});

await esbuild.build({
  entryPoints: ["src/main/preload.ts"],
  outfile: "dist-electron/preload.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["electron"],
  sourcemap: true,
  target: "node22",
});
