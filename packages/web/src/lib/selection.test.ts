import { describe, expect, it } from 'vitest';
import { clickSelection, emptySelection } from './selection';

const order = ['a', 'b', 'c', 'd', 'e'];
const keys = (s: { keys: ReadonlySet<string> }) => [...s.keys].sort();

describe('clickSelection', () => {
  it('toggles on plain clicks', () => {
    let s = clickSelection(emptySelection, order, 'b', false);
    s = clickSelection(s, order, 'd', false);
    expect(keys(s)).toEqual(['b', 'd']);
    expect(keys(clickSelection(s, order, 'b', false))).toEqual(['d']);
  });

  it('selects a range on Shift-click, in either direction', () => {
    const fromB = clickSelection(emptySelection, order, 'b', false);
    expect(keys(clickSelection(fromB, order, 'd', true))).toEqual(['b', 'c', 'd']);
    const fromD = clickSelection(emptySelection, order, 'd', false);
    expect(keys(clickSelection(fromD, order, 'a', true))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('treats a Shift-click with no anchor as a plain click', () => {
    expect(keys(clickSelection(emptySelection, order, 'c', true))).toEqual(['c']);
  });
});
