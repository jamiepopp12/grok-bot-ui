import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ps1Rel = 'windows/uia-host.ps1';
const src = readFileSync(path.join(root, ps1Rel), 'utf8');

// Text of a top-level PowerShell function, from its header to the next top-level "function".
function functionBody(name: string): string {
  const m = new RegExp(`function\\s+${name}(?=[\\s({])`).exec(src);
  if (!m) return '';
  const next = src.indexOf('\nfunction ', m.index + 1);
  return src.slice(m.index, next < 0 ? undefined : next);
}

// Lines added vs git HEAD for the host script. null when git or the repo is unavailable.
function addedLines(): string[] | null {
  try {
    const out = execFileSync('git', ['diff', 'HEAD', '--', ps1Rel], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    return out
      .split(/\r?\n/)
      .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
      .map((l) => l.slice(1));
  } catch {
    return null;
  }
}

// Mirror of Test-ShouldWakeTree in windows/uia-host.ps1.
export function shouldWakeTree(
  windowFound: boolean,
  iconic: boolean,
  treeEmpty: boolean,
  attempts: number,
  maxAttempts = 2,
): boolean {
  if (!windowFound) return false;
  if (iconic) return false;
  if (!treeEmpty) return false;
  return attempts < maxAttempts;
}

const FORBIDDEN = /\b(SetWindowPos|MoveWindow|ShowWindow|SetForegroundWindow)\b/;

describe('fix30 uia-host.ps1 accessibility wake (static checks)', () => {
  it('defines WM_GETOBJECT 0x003D', () => {
    expect(src).toMatch(/WM_GETOBJECT\s*=\s*0x003D/i);
  });

  it('declares SendMessageTimeout, EnumChildWindows and GetClassName in Native', () => {
    expect(src).toMatch(/static extern IntPtr SendMessageTimeout\(/);
    expect(src).toMatch(/static extern bool EnumChildWindows\(/);
    expect(src).toMatch(/static extern int GetClassName\(/);
  });

  it('targets Chrome_RenderWidgetHostHWND children', () => {
    expect(src).toContain('Chrome_RenderWidgetHostHWND');
  });

  it('wake function exists, uses SendMessageTimeout and guards on IsIconic', () => {
    const body = functionBody('Invoke-GrokAccessibilityWake');
    expect(body).not.toBe('');
    expect(body).toContain('SendMessageTimeout');
    expect(body).toMatch(/IsIconic/);
    expect(body).toMatch(/SMTO_ABORTIFHUNG\s*=\s*0x2/);
    expect(body).toMatch(/OBJID_CLIENT\s*=\s*-4/);
    // IsIconic guard must come before the first send.
    expect(body.indexOf('IsIconic')).toBeLessThan(body.indexOf('SendMessageTimeout'));
  });

  it('wake function itself has no window move/resize/focus calls', () => {
    expect(functionBody('Invoke-GrokAccessibilityWake')).not.toMatch(FORBIDDEN);
    expect(functionBody('Test-ShouldWakeTree')).not.toMatch(FORBIDDEN);
  });

  it('Test-ShouldWakeTree has the specified signature', () => {
    expect(src).toMatch(
      /function Test-ShouldWakeTree\(\$windowFound, \$iconic, \$treeEmpty, \$attempts, \$maxAttempts = 2\)/,
    );
  });

  it('Get-Snapshot and Invoke-Sidebar call the wake', () => {
    expect(functionBody('Get-Snapshot')).toContain('Invoke-GrokAccessibilityWake');
    expect(functionBody('Invoke-Sidebar')).toContain('Invoke-GrokAccessibilityWake');
    expect(functionBody('Get-Snapshot')).toContain('Test-ShouldWakeTree');
    expect(functionBody('Invoke-Sidebar')).toContain('Test-ShouldWakeTree');
  });

  const added = addedLines();
  // Passes vacuously once the change is committed (diff vs HEAD is empty). Run before committing.
  it.skipIf(added === null)('diff vs git HEAD adds no SetWindowPos/MoveWindow/ShowWindow/SetForegroundWindow', () => {
    const offending = (added ?? []).filter((l) => FORBIDDEN.test(l));
    expect(offending).toEqual([]);
  });
});

describe('Test-ShouldWakeTree decision table (TS mirror)', () => {
  const cases: Array<[string, boolean, boolean, boolean, number, number | undefined, boolean]> = [
    // name, windowFound, iconic, treeEmpty, attempts, maxAttempts, expected
    ['no window', false, false, true, 0, undefined, false],
    ['minimized window', true, true, true, 0, undefined, false],
    ['tree not empty', true, false, false, 0, undefined, false],
    ['covered, empty, first attempt', true, false, true, 0, undefined, true],
    ['covered, empty, second attempt', true, false, true, 1, undefined, true],
    ['attempts exhausted (default max 2)', true, false, true, 2, undefined, false],
    ['attempts beyond max', true, false, true, 5, undefined, false],
    ['custom max 4, attempt 3', true, false, true, 3, 4, true],
    ['custom max 4, attempt 4', true, false, true, 4, 4, false],
    ['max 0 never wakes', true, false, true, 0, 0, false],
    ['no window and minimized', false, true, true, 0, undefined, false],
  ];

  for (const [name, found, iconic, empty, attempts, max, expected] of cases) {
    it(name, () => {
      const got =
        max === undefined
          ? shouldWakeTree(found, iconic, empty, attempts)
          : shouldWakeTree(found, iconic, empty, attempts, max);
      expect(got).toBe(expected);
    });
  }
});
