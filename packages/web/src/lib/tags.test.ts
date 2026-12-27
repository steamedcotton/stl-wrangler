import { describe, expect, it } from 'vitest';
import { normalizeTag, toggleTagInQuery } from './tags';

describe('normalizeTag', () => {
  it('matches the server’s rules', () => {
    expect(normalizeTag('#Dungeons & Dragons')).toBe('dungeons-dragons');
    expect(normalizeTag('sci_fi')).toBe('sci-fi');
    expect(normalizeTag('Ébène')).toBe('ébène');
    expect(normalizeTag('!!!')).toBeNull();
    expect(normalizeTag('x'.repeat(41))).toBeNull();
  });
});

describe('toggleTagInQuery', () => {
  it('adds and removes #tag terms, leaving the rest alone', () => {
    expect(toggleTagInQuery('', 'miniature')).toBe('#miniature');
    expect(toggleTagInQuery('dragon', 'miniature')).toBe('dragon #miniature');
    expect(toggleTagInQuery('dragon  #Miniature #dnd', 'miniature')).toBe('dragon #dnd');
  });
});
