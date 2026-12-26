#!/usr/bin/env node
// Build-time portrait check (fix32 E1).
// Every roster bot except popp-bot must ship assets/characters/<id>/grok-avatar.<ext>
// whose sha256 equals the agent's avatar.png from the Grok Bot app.
// Source dir: $POPP_AGENT_DATA or /home/box/agent-data/agents. When it is absent
// (CI), the committed manifest assets/characters/grok-avatar-manifest.json is the
// reference and only the bundled files are verified against it.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const charsDir = path.join(root, "assets", "characters");
const manifestPath = path.join(charsDir, "grok-avatar-manifest.json");
const agentRoot = process.env.POPP_AGENT_DATA || "/home/box/agent-data/agents";
const PROFILE_AVATAR_KEYS = ["avatar", "avatarFile", "avatar_file", "avatarPath", "avatar_path", "avatarName"];

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function sniff(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString("latin1", 1, 4) === "PNG") return "png";
  if (buf.toString("latin1", 0, 4) === "GIF8") return "gif";
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  return null;
}

function sourceAvatarPath(agentDir) {
  try {
    const profile = JSON.parse(readFileSync(path.join(agentDir, "profile.json"), "utf8"));
    for (const key of PROFILE_AVATAR_KEYS) {
      if (typeof profile?.[key] === "string" && profile[key]) {
        const candidate = path.join(agentDir, path.basename(profile[key]));
        if (existsSync(candidate)) return candidate;
      }
    }
  } catch {
    // no readable profile.json: use the default name below
  }
  return path.join(agentDir, "avatar.png");
}

const errors = [];
if (!existsSync(manifestPath)) {
  console.error(`check-portraits: missing ${manifestPath}`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const useSource = existsSync(agentRoot);

for (const [id, entry] of Object.entries(manifest)) {
  if (id === "popp-bot") continue; // Popp Bot keeps its own idle.png look
  const assetPath = path.join(charsDir, id, entry.file);
  if (!existsSync(assetPath)) {
    errors.push(`${id}: missing ${path.relative(root, assetPath)}`);
    continue;
  }
  const asset = readFileSync(assetPath);
  const assetHash = sha256(asset);
  const real = sniff(asset);
  const ext = path.extname(entry.file).slice(1).toLowerCase().replace("jpeg", "jpg");
  if (real !== ext) errors.push(`${id}: ${entry.file} holds ${real ?? "unknown"} data, extension says ${ext}`);
  if (assetHash !== entry.sha256) errors.push(`${id}: asset sha256 ${assetHash.slice(0, 12)} != manifest ${entry.sha256.slice(0, 12)}`);
  if (useSource) {
    const src = sourceAvatarPath(path.join(agentRoot, entry.agentId));
    if (!existsSync(src)) {
      errors.push(`${id}: source avatar not found for agent ${entry.agentId}`);
    } else if (sha256(readFileSync(src)) !== assetHash) {
      errors.push(`${id}: bundled portrait differs from ${src}`);
    }
  }
}

if (errors.length) {
  console.error(`check-portraits: ${errors.length} problem(s)`);
  for (const line of errors) console.error(`  - ${line}`);
  process.exit(1);
}
console.log(`check-portraits: ${Object.keys(manifest).length} portraits OK (${useSource ? `source ${agentRoot}` : "manifest only"})`);
