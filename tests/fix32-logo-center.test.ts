import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LOGO_BOT_IDS, contentBounds, isLogoBot, logoOffsetFromBounds } from "../src/renderer/logo-portraits";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string) => readFileSync(root + rel, "utf8");

interface Block {
  selector: string;
  decls: Map<string, string>;
}

function blocks(css: string): Block[] {
  const out: Block[] = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = new Map<string, string>();
    for (const part of m[2].split(";")) {
      const i = part.indexOf(":");
      if (i > 0) decls.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
    }
    out.push({ selector: m[1].trim().replace(/\s+/g, " "), decls });
  }
  return out;
}

const logoBlocks = blocks(read("src/renderer/logo-stage.css"));
const find = (suffix: string) =>
  logoBlocks.find((b) => b.selector.split(",").some((s) => s.trim().endsWith(suffix)));

type Rgba = [number, number, number, number];

function paint(w: number, h: number, bg: Rgba, fg: Rgba, x0: number, y0: number, x1: number, y1: number) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1;
      data.set(inside ? fg : bg, (y * w + x) * 4);
    }
  }
  return data;
}

describe("fix32 E2: logo portraits float free and centered", () => {
  it("names the logo bots explicitly and leaves Popp Bot and characters alone", () => {
    for (const id of ["claude", "gemini", "upwork", "bambu", "linkedin", "fiverr", "bj", "bogo", "disney", "park-scout", "popp-consulting"]) {
      expect(isLogoBot(id)).toBe(true);
    }
    expect(isLogoBot("popp-bot")).toBe(false);
    expect(isLogoBot("homer")).toBe(false);
    expect(isLogoBot("mickey")).toBe(false); // photo avatar, not a logo
    expect(LOGO_BOT_IDS.size).toBeGreaterThanOrEqual(7);
  });

  it("is loaded through room-stage.css", () => {
    expect(read("src/renderer/room-stage.css")).toMatch(/@import\s+"\.\/logo-stage\.css";/);
  });

  it("draws no frame, border, ring, bezel or card background", () => {
    const frame = find(".holo-screen-frame");
    expect(frame).toBeDefined();
    expect(["0", "none"]).toContain(frame!.decls.get("border"));
    expect(frame!.decls.get("border-radius")).toBe("0");
    expect(frame!.decls.get("background")).toBe("transparent");
    expect(frame!.decls.get("box-shadow")).toBe("none");
    for (const b of logoBlocks) {
      for (const prop of ["border", "outline", "box-shadow"]) {
        const v = b.decls.get(prop);
        if (v !== undefined) expect(["0", "none"]).toContain(v);
      }
      const bg = b.decls.get("background");
      if (bg !== undefined) expect(bg).toBe("transparent");
    }
  });

  it("hides scanlines, reflection and floor shadow", () => {
    for (const part of [".holo-scanline", ".holo-reflection", ".holo-shadow"]) {
      expect(find(part)?.decls.get("display")).toBe("none");
    }
  });

  it("centers the stage box on both axes with no tilt", () => {
    const screen = find(".holo-screen");
    expect(screen).toBeDefined();
    expect(screen!.decls.get("left")).toBe("50%");
    expect(screen!.decls.get("top")).toBe("50%");
    expect(screen!.decls.get("bottom")).toBe("auto");
    expect(screen!.decls.get("transform")).toBe("translate(-50%, -50%)");
    expect(screen!.decls.get("aspect-ratio")).toBe("1 / 1");
    expect(screen!.decls.get("transform")).not.toMatch(/rotate/);
  });

  it("fits the logo without cropping and applies the offset through translate", () => {
    const img = find("holo-screen-frame img");
    expect(img?.decls.get("object-fit")).toBe("contain");
    expect(img?.decls.get("translate")).toContain("var(--logo-dx");
    expect(img?.decls.get("translate")).toContain("var(--logo-dy");
  });

  it("puts the visible logo at the true center when the image has transparent padding", () => {
    const data = paint(10, 10, [0, 0, 0, 0], [200, 30, 30, 255], 6, 1, 7, 2);
    const bounds = contentBounds(data, 10, 10)!;
    expect(bounds).toEqual({ minX: 6, minY: 1, maxX: 7, maxY: 2 });
    const { dx, dy } = logoOffsetFromBounds(bounds, 10, 10);
    expect(0.7 + dx).toBeCloseTo(0.5, 6);
    expect(0.2 + dy).toBeCloseTo(0.5, 6);
  });

  it("finds the logo on an opaque background by the corner color", () => {
    const data = paint(10, 10, [255, 255, 255, 255], [0, 0, 0, 255], 3, 3, 5, 5);
    expect(contentBounds(data, 10, 10)).toEqual({ minX: 3, minY: 3, maxX: 5, maxY: 5 });
  });

  it("centers on both axes for a non-square image shown with object-fit: contain", () => {
    const w = 20;
    const h = 10;
    const bounds = { minX: 0, minY: 0, maxX: 4, maxY: 9 };
    const { dx, dy } = logoOffsetFromBounds(bounds, w, h);
    const side = Math.max(w, h);
    const cx = (bounds.minX + bounds.maxX + 1) / 2 / w;
    const cy = (bounds.minY + bounds.maxY + 1) / 2 / h;
    expect(0.5 + (cx - 0.5) * (w / side) + dx).toBeCloseTo(0.5, 6);
    expect(0.5 + (cy - 0.5) * (h / side) + dy).toBeCloseTo(0.5, 6);
  });

  it("returns null for an image with nothing visible", () => {
    expect(contentBounds(new Uint8ClampedArray(4 * 4 * 4), 4, 4)).toBeNull();
  });
});
