import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { packIco } from "./ico-pack.mjs";

const root = process.cwd();
const source = path.join(root, "assets/popbot/poppbot-new.jpg");
const sizes = [16, 24, 32, 48, 64, 128, 256];
const scratch = mkdtempSync(path.join(tmpdir(), "popbot-icon-"));
/** Tight square around the helmet, with a little padding above the ears. */
const headCrop = "crop=340:340:262:60";

function run(filter, out) {
  const ran = spawnSync("ffmpeg", ["-y", "-i", source, "-vf", filter, "-update", "1", out], { stdio: "ignore" });
  if (ran.status !== 0) throw new Error(`ffmpeg could not build ${out}`);
}

function badge(size) {
  const ring = Math.max(1, Math.round(size / 22));
  const inner = `W/2-${ring + 1}`;
  const edge = "W/2-1";
  const sharpen = size <= 32 ? "unsharp=3:3:1.5:3:3:0.4" : "unsharp=5:5:0.85:5:5:0.25";
  const contrast = size <= 32 ? "eq=contrast=1.38:saturation=1.28:brightness=0.04" : "eq=contrast=1.22:saturation=1.16:brightness=0.02";
  return [
    headCrop,
    `scale=${size}:${size}:flags=lanczos`,
    contrast,
    sharpen,
    "format=rgba",
    `geq=r='if(between(hypot(X-W/2\\,Y-H/2)\\,${inner}\\,${edge})\\,94\\,r(X\\,Y))':g='if(between(hypot(X-W/2\\,Y-H/2)\\,${inner}\\,${edge})\\,236\\,g(X\\,Y))':b='if(between(hypot(X-W/2\\,Y-H/2)\\,${inner}\\,${edge})\\,255\\,b(X\\,Y))':a='if(lte(hypot(X-W/2\\,Y-H/2)\\,${edge})\\,255\\,0)'`,
  ].join(",");
}

mkdirSync(path.join(root, "build"), { recursive: true });
mkdirSync(path.join(root, "public"), { recursive: true });
mkdirSync(path.join(root, "assets/popbot"), { recursive: true });

const head = path.join(root, "assets/popbot/poppbot-head.png");
run(`${headCrop},scale=512:512:flags=lanczos,eq=contrast=1.18:saturation=1.12,unsharp=5:5:0.6`, head);

const frames = sizes.map((size) => {
  const out = path.join(scratch, `${size}.png`);
  run(badge(size), out);
  return { size, png: readFileSync(out) };
});
writeFileSync(path.join(root, "build/icon.ico"), packIco(frames));
writeFileSync(path.join(root, "build/icon.png"), frames.find((frame) => frame.size === 256).png);
writeFileSync(path.join(root, "build/icon-256.png"), frames.find((frame) => frame.size === 256).png);
writeFileSync(path.join(root, "public/favicon.png"), frames.find((frame) => frame.size === 256).png);
for (const frame of frames) writeFileSync(path.join(scratch, `kept-${frame.size}.png`), frame.png);
rmSync(scratch, { recursive: true, force: true });
console.log("wrote Popp Bot head icons from assets/popbot/poppbot-new.jpg");
