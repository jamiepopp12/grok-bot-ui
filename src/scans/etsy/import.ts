export interface EtsyImportShop {
  shopId: string;
  shopName: string;
}

export interface EtsyImport {
  keystring: string;
  sharedSecret: string;
  accessToken: string;
  refreshToken: string;
  shops: EtsyImportShop[];
}

const KEYS: Record<string, keyof Omit<EtsyImport, "shops"> | "shopId" | "shopName"> = {
  keystring: "keystring",
  key_string: "keystring",
  api_key: "keystring",
  shared_secret: "sharedSecret",
  sharedsecret: "sharedSecret",
  secret: "sharedSecret",
  access_token: "accessToken",
  accesstoken: "accessToken",
  refresh_token: "refreshToken",
  refreshtoken: "refreshToken",
  shop_id: "shopId",
  shopid: "shopId",
  shop_name: "shopName",
  shopname: "shopName",
  shop: "shopName",
};

function fromRecord(record: Record<string, unknown>): EtsyImport {
  const imported: EtsyImport = { keystring: "", sharedSecret: "", accessToken: "", refreshToken: "", shops: [] };
  let shopId = "";
  let shopName = "";
  for (const [rawKey, value] of Object.entries(record)) {
    if (typeof value !== "string" && typeof value !== "number") continue;
    const mapped = KEYS[rawKey.trim().toLowerCase().replace(/[\s-]+/g, "_")];
    const text = String(value).trim();
    if (!mapped || !text) continue;
    if (mapped === "shopId") shopId = text;
    else if (mapped === "shopName") shopName = text;
    else imported[mapped] = text;
  }
  if (shopId || shopName) imported.shops.push({ shopId, shopName });
  return imported;
}

function merge(into: EtsyImport, next: EtsyImport): void {
  if (next.keystring) into.keystring = next.keystring;
  if (next.sharedSecret) into.sharedSecret = next.sharedSecret;
  if (next.accessToken) into.accessToken = next.accessToken;
  if (next.refreshToken) into.refreshToken = next.refreshToken;
  into.shops.push(...next.shops);
}

export function parseEtsyImport(text: string): EtsyImport {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("Paste a token export first.");
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("That token export is not valid JSON.");
    }
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    const imported: EtsyImport = { keystring: "", sharedSecret: "", accessToken: "", refreshToken: "", shops: [] };
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      merge(imported, fromRecord(row as Record<string, unknown>));
    }
    if (!imported.keystring && !imported.accessToken && !imported.refreshToken) {
      throw new Error("The export needs a keystring, access token, or refresh token.");
    }
    return imported;
  }
  const record: Record<string, string> = {};
  for (const line of trimmed.split(/\n/)) {
    const match = /^([^:=]+)\s*[:=]\s*(.+)$/.exec(line.trim());
    if (!match) continue;
    record[match[1] ?? ""] = (match[2] ?? "").trim();
  }
  const imported = fromRecord(record);
  if (!imported.keystring && !imported.accessToken && !imported.refreshToken) {
    throw new Error("The export needs a keystring, access token, or refresh token.");
  }
  return imported;
}
