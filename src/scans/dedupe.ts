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
