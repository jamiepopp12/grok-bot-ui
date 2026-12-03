import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { packIco } from "./ico-pack.mjs";

const root = process.cwd();
const source = path.join(root, "assets/popbot/poppbot-new.jpg");
const sizes = [16, 24, 32, 48, 64, 128, 256];

function pngAt(size) {
  const out = path.join(root, "build", `popbot-${size}.png`);
  const filter = `scale=${size}:${size}:force_original_aspect_ratio=increase,crop=${size}:${size}`;
  const ran = spawnSync("ffmpeg", ["-y", "-i", source, "-vf", filter, out], { stdio: "inherit" });
  if (ran.status !== 0) throw new Error(`ffmpeg could not scale the PopBot portrait to ${size}px`);
  return readFileSync(out);
}

mkdirSync(path.join(root, "build"), { recursive: true });
mkdirSync(path.join(root, "public"), { recursive: true });
const frames = sizes.map((size) => ({ size, png: pngAt(size) }));
writeFileSync(path.join(root, "build/icon.ico"), packIco(frames));
writeFileSync(path.join(root, "build/icon.png"), frames.find((frame) => frame.size === 256).png);
writeFileSync(path.join(root, "build/icon-256.png"), frames.find((frame) => frame.size === 256).png);
writeFileSync(path.join(root, "public/favicon.png"), frames.find((frame) => frame.size === 256).png);
console.log("wrote PopBot icons from assets/popbot/poppbot-new.jpg");
