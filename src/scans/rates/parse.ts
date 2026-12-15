export function tenYearYield(csv: string): number | null {
  const lines = csv.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return null;
  const header = splitCsv(lines[0] ?? "");
  const index = header.findIndex((cell) => /10\s*yr/i.test(cell));
  if (index < 0) return null;
  for (let row = 1; row < lines.length; row += 1) {
    const cells = splitCsv(lines[row] ?? "");
    const value = Number(cells[index]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

function splitCsv(line: string): string[] {
  return line.split(",").map((cell) => cell.trim().replace(/^"|"$/g, ""));
}

/** A move of 0.1 percentage point or more is the alert. The first reading is a baseline. */
export function yieldMove(previous: number | null, current: number): { important: boolean; delta: number } {
  if (previous == null || !Number.isFinite(previous)) return { important: false, delta: 0 };
  const delta = Math.round((current - previous) * 1000) / 1000;
  return { important: Math.abs(delta) >= 0.1, delta };
}

export function isBigRelease(title: string): boolean {
  return /cpi|consumer price|employment situation|nonfarm|payroll|fomc|federal funds|rate decision|jobs report/i.test(title);
}
