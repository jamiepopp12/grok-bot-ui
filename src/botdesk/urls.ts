const PRIVATE_SUFFIXES = [".localhost", ".local", ".localdomain", ".internal", ".lan", ".home", ".home.arpa", ".arpa"];

export function publicUrlError(input: string): "bad_url" | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return "bad_url";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "bad_url";
  if (url.username || url.password) return "bad_url";
  const host = url.hostname.replace(/\.$/, "").toLowerCase();
  if (!host || isPrivateHost(host)) return "bad_url";
  return null;
}

export function isPrivateHost(host: string): boolean {
  const name = host.replace(/\.$/, "").toLowerCase();
  if (!name) return true;
  if (name === "localhost" || name === "0" || name === "broadcasthost") return true;
  if (PRIVATE_SUFFIXES.some((suffix) => name.endsWith(suffix))) return true;
  if (name.includes(":")) return isPrivateV6(name);
  if (/^0x[0-9a-f]+$/i.test(name)) return true;
  const labels = name.split(".");
  if (labels.every((label) => /^\d+$/.test(label))) {
    if (labels.length !== 4) return true;
    const parts = labels.map((label) => Number(label));
    if (parts.some((part) => part > 255)) return true;
    return isPrivateV4(parts[0]!, parts[1]!, parts[2]!, parts[3]!);
  }
  if (!name.includes(".")) return true;
  return false;
}

function isPrivateV4(a: number, b: number, c: number, d: number): boolean {
  if (d < 0) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c <= 2) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateV6(host: string): boolean {
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  const mapped = bare.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped?.[1]) return isPrivateHost(mapped[1]);
  const normalized = bare.toLowerCase();
  if (normalized === "::" || normalized === "::1") return true;
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
  if (/^fe[89ab]/.test(normalized)) return true;
  if (normalized.startsWith("ff")) return true;
  if (normalized.startsWith("2001:db8")) return true;
  return false;
}

export async function assertPublicUrl(
  input: string,
  lookup: (host: string) => Promise<string[]> = defaultLookup,
): Promise<"bad_url" | null> {
  const syntax = publicUrlError(input);
  if (syntax) return syntax;
  const host = new URL(input).hostname.replace(/\.$/, "").toLowerCase();
  if (isIpLiteral(host)) return null;
  try {
    const addresses = await lookup(host);
    if (!addresses.length) return "bad_url";
    for (const address of addresses) {
      if (isPrivateHost(address)) return "bad_url";
    }
    return null;
  } catch {
    return "bad_url";
  }
}

function isIpLiteral(host: string): boolean {
  if (host.includes(":")) return true;
  const labels = host.split(".");
  return labels.length === 4 && labels.every((label) => /^\d+$/.test(label));
}

async function defaultLookup(host: string): Promise<string[]> {
  const { lookup } = await import("node:dns/promises");
  const records = await lookup(host, { all: true, verbatim: true });
  return records.map((record) => record.address);
}
