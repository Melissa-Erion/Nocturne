// Error reports: noise is ignored, each error is sent once, and a page load sends at most 5.
const inserts: Record<string, unknown>[] = [];
jest.mock('../supabase', () => ({
  supabase: { from: () => ({ insert: (row: Record<string, unknown>) => { inserts.push(row); return Promise.resolve({ error: null }); } }) },
}));
import { ignorable, reportError } from '../errors';

test('connection drops and extension errors are not reported', () => {
  expect(ignorable('TypeError: Failed to fetch')).toBe(true);
  expect(ignorable('Load failed')).toBe(true);
  expect(ignorable('ResizeObserver loop completed with undelivered notifications.')).toBe(true);
  expect(ignorable('x is undefined', 'at foo (chrome-extension://abc/content.js:1:1)')).toBe(true);
  expect(ignorable("Cannot read properties of undefined (reading 'kg')")).toBe(false);
});

test('each error is sent once, at most 5 per page load, with no personal fields', () => {
  reportError('render', new Error('Boom'), '/meals');
  reportError('render', new Error('Boom'), '/meals');
  reportError('error', 'Failed to fetch');
  expect(inserts).toHaveLength(1);
  expect(inserts[0]).toMatchObject({ kind: 'render', message: 'Boom', screen: '/meals' });
  expect(Object.keys(inserts[0]).sort()).toEqual(['app_version', 'kind', 'message', 'screen', 'stack', 'user_agent']);
  for (let i = 0; i < 10; i++) reportError('error', new Error(`E${i}`));
  expect(inserts).toHaveLength(5);
});
