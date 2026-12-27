import { describe, expect, it } from 'vitest';
import { addTag, effectiveChanges, removeTag, tagChips } from './tagEditing';

const items = [
  { id: 1, name: 'orc.stl', tags: ['miniature', 'painted'] },
  { id: 2, name: 'elf.stl', tags: ['miniature'] },
];
const none = { add: [], remove: [] };

describe('tag editing', () => {
  it('shows tags every Item has, and tags only some have', () => {
    expect(tagChips(items, none)).toEqual([
      { name: 'miniature', count: 2, coverage: 'all' },
      { name: 'painted', count: 1, coverage: 'some' },
    ]);
  });

  it('adding a partial tag gives it to all; removing takes it from all', () => {
    const changes = removeTag(addTag(none, 'painted'), 'miniature');
    expect(tagChips(items, changes)).toEqual([{ name: 'painted', count: 2, coverage: 'all' }]);
    expect(effectiveChanges(items, changes)).toEqual({ add: ['painted'], remove: ['miniature'] });
  });

  it('drops changes that do nothing', () => {
    const changes = removeTag(addTag(addTag(none, 'miniature'), 'boss'), 'boss');
    expect(effectiveChanges(items, changes)).toEqual({ add: [], remove: [] });
  });
});
