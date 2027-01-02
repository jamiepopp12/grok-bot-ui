import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NATIVE_TRANSFER_GRACE_MS } from "../src/secretary/native-transfer";

const harnessPath = fileURLToPath(new URL("../windows/transfer-vm.ps1", import.meta.url));
const harness = readFileSync(harnessPath, "utf8");

describe("fix40c transfer-vm stand-in harness", () => {
  it("sends four extra still-listening partials after hang-up and before force", () => {
    const shot = harness.indexOf('Shot "03-after-hangup.png"');
    const force = harness.indexOf('(Join-Path $control "force")');
    expect(shot).toBeGreaterThanOrEqual(0);
    expect(force).toBeGreaterThan(shot);

    const between = harness.slice(shot, force);
    expect(between).toContain("for ($extra = 0; $extra -lt 4; $extra++)");
    expect(between).toContain('Send-Probe @{ id = (40 + $extra); kind = "partial"; text = "still listening $partialN" }');
  });

  it("still requires at least three partials during transfer", () => {
    expect(harness).toContain('Add-Check "partials during transfer" ($partialsAfter.Count -ge 3)');
  });

  it("replaces the grok reply check with the native transfer grace check", () => {
    expect(harness).not.toContain("hang-up before grok reply");
    expect(harness).toContain('Add-Check "hang-up after native transfer grace" $graceOk $graceDetail');
    expect(harness).toContain('$_ -match "transfer native timeout, ui fallback"');
    expect(harness).toContain('$_ -match "transfer native followed homer"');

    const graceLine = harness.split(/\r?\n/).find((line) => line.includes("$graceOk = "));
    expect(graceLine).toBeDefined();
    expect(graceLine).toContain("$timeoutLine");
    expect(graceLine).toContain("($nativeFollowed -eq 0)");
    expect(graceLine).toContain("($graceDelta -ge ");
    expect(graceLine).toContain("($graceDelta -le ");
  });

  it("keeps grace bounds aligned with NATIVE_TRANSFER_GRACE_MS", () => {
    const lower = harness.match(/\$graceDelta -ge ([0-9.]+)/);
    const upper = harness.match(/\$graceDelta -le ([0-9.]+)/);
    expect(lower).not.toBeNull();
    expect(upper).not.toBeNull();

    const lowerBound = Number(lower![1]);
    const upperBound = Number(upper![1]);
    const graceSeconds = NATIVE_TRANSFER_GRACE_MS / 1000;

    expect(lowerBound).toBe(3.8);
    expect(upperBound).toBe(7);
    expect(lowerBound).toBeLessThan(graceSeconds);
    expect(graceSeconds - lowerBound).toBeLessThanOrEqual(0.5);
    expect(upperBound).toBeCloseTo(graceSeconds + 3, 6);
  });
});
