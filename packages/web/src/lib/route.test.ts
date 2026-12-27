import { describe, expect, it } from 'vitest';
import { parseRoute, routeHref, type Route } from './route';

describe('routes', () => {
  it.each<Route>([
    { view: 'folder', path: '' },
    { view: 'folder', path: 'minis/Red Dragon (v2)/50% scale #1' },
    { view: 'folder', path: 'éclair/ドラゴン' },
    { view: 'model', id: 3, partId: null },
    { view: 'model', id: 3, partId: 17 },
    { view: 'stl', id: 9 },
    { view: 'items', query: '' },
    { view: 'items', query: 'dragon #miniature 50% a+b?&=' },
  ])('round-trips %j', (route) => {
    expect(parseRoute(routeHref(route))).toEqual(route);
  });

  it('falls back to the library root for anything it does not understand', () => {
    for (const hash of ['', '#', '#/nope', '#/model/abc', '#/stl/', '#/folder/%E0%A4%A']) {
      expect(parseRoute(hash)).toEqual({ view: 'folder', path: '' });
    }
  });
});

describe('trash route', () => {
  it('round-trips', () => {
    expect(parseRoute(routeHref({ view: 'trash' }))).toEqual({ view: 'trash' });
  });
});
