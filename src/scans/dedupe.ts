export interface EventDraft {
  id: string;
  source: string;
  shop: string;
  type: string;
  title: string;
  important: boolean;
  reason: string;
}

export function eventIdFor(draft: Pick<EventDraft, "source" | "type" | "id">): string {
  return `${draft.source}:${draft.type}:${draft.id}`;
}

/** Enough for the full CPSC catalog plus later recalls, not a 5,000-id window. */
export const SEEN_ID_CAP = 50_000;

/**
 * Ids from the document just fetched are always kept. Older ids fill whatever
 * room is left under the cap. A catalog larger than the cap is kept whole,
 * because dropping part of it makes the next run call those rows new.
 */
export function retainSeenIds(previous: readonly string[], mustKeep: readonly string[], cap = SEEN_ID_CAP): string[] {
  const seen = new Set<string>();
  const required: string[] = [];
  for (const id of mustKeep) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    required.push(id);
  }
  const extras: string[] = [];
  const extraRoom = Math.max(0, cap - required.length);
  for (let index = previous.length - 1; index >= 0 && extras.length < extraRoom; index -= 1) {
    const id = previous[index] ?? "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    extras.push(id);
  }
  extras.reverse();
  return [...extras, ...required];
}

export function dedupeEvents(drafts: EventDraft[], seen: ReadonlySet<string>): EventDraft[] {
  const out: EventDraft[] = [];
  const local = new Set<string>();
  for (const draft of drafts) {
    const id = eventIdFor(draft);
    if (seen.has(id) || local.has(id)) continue;
    local.add(id);
    out.push(draft);
  }
  return out;
}

/** One wake payload per source: important events that have not already woken a bot. */
export function wakeBatch(drafts: EventDraft[], alreadyWoken: ReadonlySet<string>): EventDraft[] {
  const out: EventDraft[] = [];
  const local = new Set<string>();
  for (const draft of drafts) {
    if (!draft.important) continue;
    const id = eventIdFor(draft);
    if (alreadyWoken.has(id) || local.has(id)) continue;
    local.add(id);
    out.push(draft);
  }
  return out;
}
