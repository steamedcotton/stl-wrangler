import type { TagChanges, TagTarget } from './dialogs';

export interface TagChip {
  name: string;
  /** 'all': every Item will have it. 'some': only `count` of them do, and will keep it. */
  coverage: 'all' | 'some';
  count: number;
}

/** The chips the tag editor shows for `items` once `changes` are applied. */
export function tagChips(items: TagTarget[], changes: TagChanges): TagChip[] {
  const counts = new Map<string, number>();
  for (const item of items) for (const t of item.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  for (const t of changes.add) counts.set(t, items.length);
  for (const t of changes.remove) counts.delete(t);
  return [...counts]
    .map(([name, count]) => ({ name, count, coverage: count === items.length ? ('all' as const) : ('some' as const) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function addTag(changes: TagChanges, tag: string): TagChanges {
  return { add: [...changes.add.filter((t) => t !== tag), tag], remove: changes.remove.filter((t) => t !== tag) };
}

export function removeTag(changes: TagChanges, tag: string): TagChanges {
  return { add: changes.add.filter((t) => t !== tag), remove: [...changes.remove.filter((t) => t !== tag), tag] };
}

/** Changes that would actually do something (e.g. adding a tag every Item already has does not). */
export function effectiveChanges(items: TagTarget[], changes: TagChanges): TagChanges {
  return {
    add: changes.add.filter((t) => !items.every((i) => i.tags.includes(t))),
    remove: changes.remove.filter((t) => items.some((i) => i.tags.includes(t))),
  };
}
