import { expect, test } from 'vitest';
import { arrow, rectangle } from '../test-elements.ts';
import { readingOrder } from './reading-order.ts';

const at = (id: string, x: number, y: number) => ({ ...rectangle, id, x, y });

test('reads rows from the top and each row from the left, however uneven it is', () => {
  const line = { ...arrow, id: 'arrow', start: { x: 300, y: 330 }, end: { x: 150, y: 300 } };
  const elements = [at('d', 0, 300), at('b', 200, 0), line, at('c', 400, 12), at('a', 0, 25)];
  expect(readingOrder(elements)).toEqual(['a', 'b', 'c', 'd', 'arrow']);
});

test('a staircase is not one long row', () => {
  const steps = [at('a', 400, 0), at('b', 300, 30), at('c', 200, 60), at('d', 100, 90)];
  expect(readingOrder(steps)).toEqual(['b', 'a', 'd', 'c']);
});
