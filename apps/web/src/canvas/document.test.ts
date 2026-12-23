import { expect, test, vi } from 'vitest';
import { arrow, rectangle, sticky } from '../test-elements.ts';
import { BoardDocument } from './document.ts';

test('each change is one undo step, however many elements it has', () => {
  const document = new BoardDocument([rectangle]);
  expect(document.canUndo).toBe(false);

  document.change([{ ...rectangle, x: 10 }, sticky]);
  document.change([{ ...rectangle, x: 20 }]);
  document.undo();
  expect(document.elements.get('rectangle')).toEqual({ ...rectangle, x: 10 });
  document.undo();
  expect([...document.elements.values()]).toEqual([rectangle]);
  expect(document.canUndo).toBe(false);

  document.redo();
  document.redo();
  expect(document.elements.get('rectangle')).toEqual({ ...rectangle, x: 20 });
  expect(document.elements.get('sticky')).toEqual(sticky);
});

test('undo brings back a deleted element with all its properties', () => {
  const document = new BoardDocument([arrow]);
  document.change([], ['arrow']);
  expect(document.elements.size).toBe(0);
  document.undo();
  expect(document.elements.get('arrow')).toEqual(arrow);
});

test('a change that changes nothing is not a step', () => {
  const document = new BoardDocument([arrow]);
  const listener = vi.fn();
  document.subscribe(listener);
  document.change([{ ...arrow, start: { ...arrow.start } }]);
  expect(listener).not.toHaveBeenCalled();
  expect(document.canUndo).toBe(false);
});
