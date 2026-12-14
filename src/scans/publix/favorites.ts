export interface FavoriteRule {
  label: string;
  includes: string[];
  excludes: string[];
}

const PRESETS: Record<string, FavoriteRule> = {
  coffee: { label: "coffee", includes: ["coffee"], excludes: ["pod", "k-cup", "kcup", "k cup", "creamer"] },
  v8: { label: "V8", includes: ["v8"], excludes: [] },
  creamer: { label: "creamer", includes: ["creamer"], excludes: [] },
  ghost: { label: "Ghost", includes: ["ghost"], excludes: [] },
  andre: { label: "Andre", includes: ["andre"], excludes: [] },
  capriccio: { label: "Capriccio", includes: ["capriccio"], excludes: [] },
  cholula: { label: "Cholula", includes: ["cholula"], excludes: [] },
  "florida's natural": { label: "Florida's Natural", includes: ["florida's natural", "floridas natural"], excludes: [] },
  "ocean spray": { label: "Ocean Spray", includes: ["ocean spray"], excludes: [] },
  "general mills cereals": {
    label: "General Mills cereals",
    includes: ["general mills", "cheerios", "cinnamon toast crunch", "lucky charms", "cocoa puffs", "trix", "reeses puffs", "reese's puffs", "golden grahams", "chex", "wheaties", "fiber one", "cookie crisp", "kix"],
    excludes: [],
  },
  "nature valley": { label: "Nature Valley", includes: ["nature valley"], excludes: [] },
  "pop-tarts": { label: "Pop-Tarts", includes: ["pop-tarts", "pop-tart", "pop tarts", "pop tart", "poptarts", "poptart"], excludes: [] },
};

function termTest(haystack: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`, "i").test(haystack);
}

export function favoriteRulesFromLines(lines: string[]): FavoriteRule[] {
  const rules: FavoriteRule[] = [];
  for (const line of lines) {
    const label = line.trim();
    if (!label) continue;
    const preset = PRESETS[label.toLowerCase()];
    if (preset) {
      rules.push(preset);
      continue;
    }
    const includes: string[] = [];
    const excludes: string[] = [];
    for (const piece of label.split(/\s+/)) {
      if (piece.startsWith("!") && piece.length > 1) excludes.push(piece.slice(1));
      else includes.push(piece);
    }
    if (includes.length) rules.push({ label, includes, excludes });
  }
  return rules;
}

export function matchFavorite(name: string, brand: string, rules: FavoriteRule[]): FavoriteRule | null {
  const haystack = `${brand} ${name}`.toLowerCase();
  for (const rule of rules) {
    if (rule.excludes.some((term) => termTest(haystack, term))) continue;
    if (rule.includes.some((term) => termTest(haystack, term))) return rule;
  }
  return null;
}

export function isBogo(parts: { name?: string | null; sale_story?: string | null; pre_price_text?: string | null; post_price_text?: string | null }): boolean {
  const text = [parts.name, parts.sale_story, parts.pre_price_text, parts.post_price_text].filter(Boolean).join(" ");
  return /\bbogo\b|\bb1g1\b|buy one,? get one|buy 1 get 1/i.test(text);
}
