export interface WorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HalfLayout {
  side: "left" | "right";
  ours: WorkArea;
  other: WorkArea;
}

/** Split a monitor's work area into two side-by-side halves. */
export function halfLayout(work: WorkArea, side: "left" | "right"): HalfLayout {
  const width = Math.floor(work.width / 2);
  const rest = work.width - width;
  const oursX = side === "left" ? work.x : work.x + width;
  const otherX = side === "left" ? work.x + width : work.x;
  return {
    side,
    ours: { x: oursX, y: work.y, width: side === "left" ? width : rest, height: work.height },
    other: { x: otherX, y: work.y, width: side === "left" ? rest : width, height: work.height },
  };
}
