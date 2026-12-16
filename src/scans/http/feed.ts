import { matchesKeyword } from "../presets";

export interface FeedRow {
  id: string;
  title: string;
}

export interface FeedPlan {
  seenKeep: string[];
  seenAdd: string[];
  events: { id: string; title: string }[];
  /** The saved id window had dropped part of a large catalog, so this run is a baseline. */
  rebaseline: boolean;
}

/**
 * A catalog bigger than the saved id list was being reported as new every run.
 * CPSC is about 10,000 recalls and the list kept 5,000, which alternated
 * 5,123 and 4,746. Remember the whole catalog. A large list that is only
 * partly remembered is recorded again without an alert.
 */
export function httpFeedPlan(input: {
  watchId: string;
  keyword: string;
  ready: boolean;
  seen: ReadonlySet<string>;
  entries: FeedRow[];
}): FeedPlan {
  const rows = input.entries
    .filter((entry) => entry.id && entry.title)
    .map((entry) => ({
      id: entry.id,
      title: entry.title,
      key: `http:${input.watchId}:feed:${entry.id}`,
    }));
  const seenKeep = rows.map((row) => row.key);
  const known = seenKeep.filter((key) => input.seen.has(key)).length;
  const rebaseline = input.ready && seenKeep.length >= 1000 && known > 0 && known < seenKeep.length * 0.98;
  if (!input.ready || rebaseline) {
    return { seenKeep, seenAdd: seenKeep, events: [], rebaseline };
  }
  const events: { id: string; title: string }[] = [];
  const seenAdd: string[] = [];
  for (const row of rows) {
    if (input.seen.has(row.key)) continue;
    if (input.keyword.trim() && !matchesKeyword(row.title, input.keyword)) {
      seenAdd.push(row.key);
      continue;
    }
    events.push({ id: row.id, title: row.title });
  }
  return { seenKeep, seenAdd, events, rebaseline: false };
}
