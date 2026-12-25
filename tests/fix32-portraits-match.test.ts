import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { BOTS } from "../src/bots/map";
import { PORTRAITS } from "../src/renderer/portraits";
import { transferredAvatar } from "../src/secretary/avatar";

const root = fileURLToPath(new URL("..", import.meta.url));
const sha256 = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

interface Entry {
  agentId: string;
  file: string;
  sha256: string;
  format: string;
}
const manifest = JSON.parse(readFileSync(`${root}assets/characters/grok-avatar-manifest.json`, "utf8")) as Record<string, Entry>;
// popp-bot keeps its own idle.png look; snake has no Grok Bot agent and keeps its legacy portrait.
const EXEMPT = new Set(["popp-bot", "snake"]);
const portraitsSource = readFileSync(`${root}src/renderer/portraits.ts`, "utf8");
const agentDir = process.env.POPP_AGENT_DATA || "/home/box/agent-data/agents";

describe("fix32 E1: portraits match the real Grok Bot avatars", () => {
  it("covers every roster bot except the exempt ones", () => {
    const missing = BOTS.map((b) => b.id).filter((id) => !EXEMPT.has(id) && !manifest[id]);
    expect(missing).toEqual([]);
  });

  it("bundles each avatar byte-for-byte as grok-avatar.<real format>", () => {
    for (const [id, entry] of Object.entries(manifest)) {
      const file = `${root}assets/characters/${id}/${entry.file}`;
      expect(existsSync(file), `${id}: ${entry.file} exists`).toBe(true);
      expect(sha256(readFileSync(file)), id).toBe(entry.sha256);
    }
  });

  it("maps every roster bot to its grok-avatar file, with no Popp Bot fallback", () => {
    for (const [id, entry] of Object.entries(manifest)) {
      expect(portraitsSource, id).toContain(`"../../assets/characters/${id}/${entry.file}"`);
      expect(PORTRAITS[id], id).toBeTruthy();
      expect(transferredAvatar(id, PORTRAITS, PORTRAITS["popp-bot"]).source, id).toBe("roster");
    }
    expect(PORTRAITS["popp-consulting"]).not.toBe(PORTRAITS["popp-bot"]);
  });

  it("leaves Popp Bot's own look alone", () => {
    expect(portraitsSource).toContain('"../../assets/characters/popp-bot/idle.png"');
    expect(manifest["popp-bot"]).toBeUndefined();
  });

  it("passes the build-time check in manifest-only mode", () => {
    const run = spawnSync(process.execPath, [`${root}scripts/check-portraits.mjs`], {
      env: { ...process.env, POPP_AGENT_DATA: `${root}no-such-agent-dir` },
      encoding: "utf8",
    });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  it.runIf(existsSync(agentDir))("matches the live agent avatar.png files when the source dir exists", () => {
    const run = spawnSync(process.execPath, [`${root}scripts/check-portraits.mjs`], { encoding: "utf8" });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });
});
