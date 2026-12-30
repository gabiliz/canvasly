import type { ArrowElement, CanvasElement, RectangleElement } from '@canvasly/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { createElement } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, ellipse, rectangle, sticky } from '../test-elements.ts';
import { type ArrangeAction, arrange, arrangeableOf, canArrange } from './arrange.ts';
import { ArrangeMenu } from './arrange-menu.tsx';
import { CanvasView } from './canvas-view.tsx';
import { COMMANDS, isEnabled } from './commands.ts';
import { BoardDocument } from './document.ts';
import { shapeBounds } from './elements.ts';
import type { CanvasEngine } from './engine.ts';
import { comparePaintOrder } from './scene.ts';

afterEach(cleanup);

const box = (id: string, x: number, more: Partial<RectangleElement> = {}): RectangleElement => ({
  ...rectangle,
  id,
  x,
  width: 10,
  height: 10,
  ...more,
});

/** Runs the action on some of the elements. Gives what changed, and the board after it. */
function run(action: ArrangeAction, all: readonly CanvasElement[], ids?: readonly string[]) {
  const elements = new Map(all.map((element) => [element.id, element]));
  const selected = all.filter(({ id }) => !ids || ids.includes(id));
  const changed = arrange(action, selected, elements);
  const after = new Map(elements);
  for (const element of changed) after.set(element.id, element);
  return {
    changed: changed.map(({ id }) => id).sort(),
    after,
    get: (id: string) => after.get(id) as CanvasElement,
    order: () => [...after.values()].sort(comparePaintOrder).map(({ id }) => id),
    again: () => run(action, [...after.values()], ids).changed,
  };
}

const can = (action: ArrangeAction, selected: CanvasElement[], others: CanvasElement[] = []) => {
  const elements = new Map([...selected, ...others].map((element) => [element.id, element]));
  return canArrange(action, arrangeableOf(selected, elements));
};

describe('order', () => {
  const all = [box('a', 0, { z: 1 }), box('b', 0, { z: 2 }), box('c', 0, { z: 3 })];

  test('several keep their order, and the rest is not written', () => {
    const front = run('front', all, ['a', 'b']);
    expect(front.order()).toEqual(['c', 'a', 'b']);
    expect(front.changed).toEqual(['a', 'b']);
    const back = run('back', all, ['b', 'c']);
    expect(back.order()).toEqual(['b', 'c', 'a']);
    expect(back.changed).toEqual(['b', 'c']);
  });

  test('goes under what is already below zero, and over a board that is all below zero', () => {
    const low = [box('a', 0, { z: -7 }), box('b', 0, { z: -5 }), box('c', 0, { z: -6 })];
    expect(run('back', low, ['b']).get('b').z).toBeLessThan(-7);
    expect(run('front', low, ['a']).order()).toEqual(['c', 'b', 'a']);
  });

  test('the same z is settled by the id', () => {
    const tied = [box('a', 0), box('b', 0), box('c', 0)];
    expect(run('front', tied, ['a']).order()).toEqual(['b', 'c', 'a']);
    expect(run('back', tied, ['c']).order()).toEqual(['c', 'a', 'b']);
    // Already there, thanks to its id.
    expect(run('front', tied, ['c']).changed).toEqual([]);
  });

  test('nothing is written twice, and a locked one stays', () => {
    expect(run('front', all, ['a', 'b']).again()).toEqual([]);
    expect(run('back', all, ['b', 'c']).again()).toEqual([]);
    expect(run('front', all).changed).toEqual([]);
    const [a, ...rest] = all;
    const locked = [{ ...a, locked: true } as CanvasElement, ...rest];
    expect(run('front', locked, ['a', 'b']).changed).toEqual(['b']);
  });
});

describe('groups', () => {
  const one = [box('a', 0, { groupId: 'one' }), box('b', 0, { groupId: 'one' })];

  test('elements of other groups move to the new one', () => {
    const { changed, get } = run('group', [...one, box('c', 0)], ['b', 'c']);
    expect(changed).toEqual(['b', 'c']);
    expect(get('b').groupId).toBe(get('c').groupId);
    expect(get('b').groupId).not.toBe('one');
  });

  test('ungrouping writes null, and only on what was in a group', () => {
    const left = box('left', 0, { groupId: 'another' });
    const { changed, get } = run('ungroup', [...one, box('c', 0), left]);
    expect(changed).toEqual(['a', 'b']);
    expect(get('a').groupId).toBeNull();
  });

  test('are possible only when they change something', () => {
    expect(can('group', one)).toBe(false);
    expect(can('group', [...one, box('c', 0)])).toBe(true);
    expect(can('group', [box('c', 0)])).toBe(false);
    expect(can('group', [box('c', 0), box('d', 0, { locked: true })])).toBe(false);
    expect(can('ungroup', one)).toBe(true);
    // The other one of the group is gone.
    expect(can('ungroup', one.slice(1))).toBe(false);
    expect(can('group', [box('a', 0, { groupId: 'x' }), box('b', 0, { groupId: 'y' })])).toBe(true);
  });
});

test('a lock is for what is not locked, and the other way around', () => {
  const all = [box('a', 0), box('b', 0, { locked: true })];
  expect(run('lock', all).changed).toEqual(['a']);
  expect(run('unlock', all).changed).toEqual(['b']);
  expect(run('unlock', all).get('b').locked).toBe(false);
  expect(can('lock', all.slice(1))).toBe(false);
  expect(can('unlock', all.slice(0, 1))).toBe(false);
});

describe('alignment', () => {
  const all = [
    box('a', 0, { y: 0 }),
    box('b', 50, { y: 30, width: 20, height: 40 }),
    box('c', 100, { y: 5 }),
  ];

  test.each([
    ['left', 'x', [0, 0, 0]],
    ['center', 'x', [50, 45, 50]],
    ['right', 'x', [100, 90, 100]],
    ['top', 'y', [0, 0, 0]],
    ['middle', 'y', [30, 15, 30]],
    ['bottom', 'y', [60, 30, 60]],
  ] as const)('%s', (action, axis, expected) => {
    const { after, again } = run(action, all);
    expect([...after.values()].map((element) => 'x' in element && element[axis])).toEqual(expected);
    const other = axis === 'x' ? 'y' : 'x';
    expect([...after.values()].map((element) => 'x' in element && element[other])).toEqual(
      all.map((element) => element[other]),
    );
    expect(again()).toEqual([]);
  });

  test('what is in place already is not written', () => {
    expect(run('left', all).changed).toEqual(['b', 'c']);
  });

  test('a group is one thing', () => {
    const grouped = [
      box('a', 100, { groupId: 'one' }),
      box('b', 130, { groupId: 'one' }),
      box('c', 20),
    ];
    const { get } = run('left', grouped);
    expect(get('a')).toMatchObject({ x: 20 });
    expect(get('b')).toMatchObject({ x: 50 });
    expect(can('left', grouped.slice(0, 2))).toBe(false);
    expect(can('left', grouped)).toBe(true);
    expect(can('spaceAcross', grouped)).toBe(false);
  });

  test('a rotated element counts by the box around it', () => {
    const { get } = run('left', [box('a', 0), box('b', 50, { height: 30, rotation: Math.PI / 2 })]);
    expect(shapeBounds(get('b')).minX).toBeCloseTo(0);
    expect(get('b')).toMatchObject({ rotation: Math.PI / 2 });
  });

  test('a locked one does not move, and the others use its bounds', () => {
    const { changed, get } = run('left', [box('a', 40), box('b', 0, { locked: true })]);
    expect(changed).toEqual(['a']);
    expect(get('a')).toMatchObject({ x: 0 });
    expect(run('right', [box('a', 40), box('b', 0, { locked: true })]).changed).toEqual([]);
    // Moving the rest of a group would break it up.
    const group = { groupId: 'one' };
    const held = [box('a', 40, group), box('b', 60, { ...group, locked: true }), box('c', 0)];
    expect(run('left', held).changed).toEqual([]);
    expect(run('right', held).changed).toEqual(['c']);
  });

  test('spacing gives equal gaps between the first and the last', () => {
    const row = [box('d', 200), box('b', 12, { width: 30 }), box('a', 0), box('c', 60)];
    const { again, changed, get } = run('spaceAcross', row);
    expect(changed).toEqual(['b', 'c']);
    expect(get('b')).toMatchObject({ x: 60 });
    expect(get('c')).toMatchObject({ x: 140 });
    expect(again()).toEqual([]);
    const column = row.map((element) => ({ ...element, x: 0, y: element.x, height: 10 }));
    expect(run('spaceDown', column).changed).toEqual(['b', 'c']);
    expect(run('spaceAcross', column).changed.length).toBeLessThan(4);
    expect(can('spaceAcross', row.slice(2))).toBe(false);
  });

  test('spacing overlaps by the same when there is no space', () => {
    const { get } = run('spaceAcross', [box('a', 0), box('b', 1), box('c', 14)]);
    expect(get('b')).toMatchObject({ x: 7 });
  });

  test('spacing is equal on each side of a locked one', () => {
    const row = [box('a', 0), box('b', 11), box('c', 50, { locked: true }), box('d', 65)];
    const { changed, get } = run('spaceAcross', [...row, box('e', 110)]);
    expect(changed).toEqual(['b', 'd']);
    expect(get('b')).toMatchObject({ x: 25 });
    expect(get('d')).toMatchObject({ x: 80 });
  });

  describe('arrows', () => {
    const link: ArrowElement = { ...arrow, startBinding: 'a', endBinding: 'b' };
    const points = [{ x: 25, y: 80 }];

    test('an attached one does not count, and is not written', () => {
      expect(can('left', [box('a', 0), link], [box('b', 0)])).toBe(false);
      const { changed } = run('top', [box('a', 0), box('b', 50, { y: 40 }), link]);
      expect(changed).toEqual(['b']);
    });

    test('a free one, or one whose element is gone, counts by its bounds', () => {
      const { get } = run('left', [
        box('a', -20),
        { ...link, startBinding: null, endBinding: 'x' },
      ]);
      expect(get('arrow')).toMatchObject({ start: { x: -20 }, end: { x: 80 } });
    });

    test('one with a loose end goes along with its group, once and with its points', () => {
      const group = { groupId: 'one' };
      const half: ArrowElement = {
        ...link,
        ...group,
        endBinding: null,
        start: { x: 210, y: 5 },
        end: { x: 400, y: 5 },
        points,
      };
      const all = [box('a', 200, group), half, box('c', 0)];
      const { again, changed, get } = run('left', all);
      expect(changed).toEqual(['a', 'arrow']);
      expect(get('a')).toMatchObject({ x: 0 });
      expect(get('arrow')).toMatchObject({ end: { x: 200, y: 5 }, points: [{ x: -175, y: 80 }] });
      expect(again()).toEqual([]);
      // It does not count for the bounds of the group.
      expect(run('right', all).get('c')).toMatchObject({ x: 200 });
      // Without a group it stays, and a lock on it holds the group.
      const alone = { ...half, groupId: null };
      expect(run('left', [box('a', 200), alone, box('c', 0)]).changed).toEqual(['a']);
      const held = { ...half, locked: true };
      expect(run('left', [box('a', 200, group), held, box('c', 0)]).changed).toEqual([]);
    });

    test('one with a loose end goes along when its group is spaced', () => {
      const group = { groupId: 'one' };
      const half = { ...link, ...group, endBinding: null, end: { x: 40, y: 5 } };
      const row = [box('c', 0), box('a', 20, group), half, box('d', 100)];
      expect(run('spaceAcross', row).get('a')).toMatchObject({ x: 50 });
      expect(run('spaceAcross', row).get('arrow')).toMatchObject({ end: { x: 70, y: 5 } });
    });

    test('one with both ends attached in a group moves only its points', () => {
      const group = { groupId: 'one' };
      const both = { ...link, ...group, points };
      const all = [box('a', 20, group), box('b', 40, group), both, box('c', 0)];
      expect(run('left', all).get('arrow')).toEqual({ ...both, points: [{ x: 5, y: 80 }] });
    });

    test.each([
      ['a', 'b', 'c', 'arrow'],
      ['a', 'b', 'c'],
    ])('points go along once when both of its elements move: %s %s %s %s', (...ids) => {
      const boxes = [box('a', 20), box('b', 20, { y: 50 }), box('c', 0)];
      const { get, changed } = run('left', [...boxes, { ...link, points }], ids);
      expect(changed).toEqual(['a', 'arrow', 'b']);
      // Its ends are computed, so they are as they were saved.
      expect(get('arrow')).toEqual({ ...link, points: [{ x: 5, y: 80 }] });
    });

    test('points stay when only one of them moves, or when the arrow is locked', () => {
      const boxes = [box('a', 0), box('b', 20)];
      expect(run('left', [...boxes, { ...link, points }]).changed).toEqual(['b']);
      const three = [box('a', 20), box('b', 20), box('c', 0)];
      const { changed } = run('left', [...three, { ...link, points, locked: true }]);
      expect(changed).toEqual(['a', 'b']);
    });
  });
});

function setup(elements: CanvasElement[], readOnly = false) {
  stubCanvas({ width: 800, height: 600 });
  const doc = new Y.Doc();
  const board = new BoardDocument(elements, doc);
  let engine: CanvasEngine | undefined;
  const props = {
    document: board,
    readOnly,
    children: (created: CanvasEngine) => {
      engine = created;
      return createElement(ArrangeMenu, { engine: created });
    },
  };
  const view = render(createElement(CanvasView, props));
  if (!engine) throw new Error('No engine');
  const press = (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    act(() => {
      (document.activeElement ?? document.body).dispatchEvent(event);
    });
    return event;
  };
  const other = (change: (theirs: BoardDocument) => void) => {
    const theirs = new Y.Doc();
    Y.applyUpdate(theirs, Y.encodeStateAsUpdate(doc));
    change(new BoardDocument([], theirs));
    act(() => Y.applyUpdate(doc, Y.encodeStateAsUpdate(theirs), 'other'));
  };
  return {
    ...view,
    board,
    engine,
    other,
    press,
    announced: () => screen.getByRole('status').textContent?.trim(),
  };
}

const menu = () => screen.queryByRole('button', { name: 'Arrange' });
const button = (name: string) =>
  within(screen.getByRole('dialog', { name: 'Arrange' })).getByRole('button', { name });
const isDisabled = (name: string) => button(name).getAttribute('aria-disabled') === 'true';

describe('the menu', () => {
  test('is there only with a selection, and never for viewers', () => {
    const { engine } = setup([rectangle]);
    expect(menu()).toBeNull();
    act(() => engine.select(['rectangle']));
    expect(menu()).not.toBeNull();
    act(() => engine.select([]));
    expect(menu()).toBeNull();
    cleanup();
    const viewer = setup([rectangle], true);
    act(() => viewer.engine.select(['rectangle']));
    expect(menu()).toBeNull();
  });

  test('has every command with its name, and shows the locks', async () => {
    const { board, container, engine, other } = setup([rectangle, ellipse, sticky]);
    act(() => engine.selectAll());
    fireEvent.click(menu() as HTMLElement);
    for (const { label } of COMMANDS.filter(({ id }) => id.startsWith('arrange-')))
      expect(button(label)).toBeTruthy();
    expect(screen.getByText('Not locked')).toBeTruthy();
    expect(isDisabled('Unlock')).toBe(true);
    fireEvent.click(button('Lock'));
    expect([...board.elements.values()].every(({ locked }) => locked)).toBe(true);
    expect(screen.getByText('Locked', { selector: '[role="dialog"] p' })).toBeTruthy();
    // Disabled, but the focus can stay on it.
    expect(isDisabled('Lock')).toBe(true);
    expect(isDisabled('Align left')).toBe(true);
    fireEvent.click(button('Align left'));
    other((theirs) => theirs.change([{ ...sticky, locked: false }]));
    expect(screen.getByText('2 of 3 locked')).toBeTruthy();
    expect(isDisabled('Lock')).toBe(false);
    const { violations } = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(violations).toEqual([]);
  });
});

describe('with only the keyboard', () => {
  const ctrl = { ctrlKey: true };
  const ctrlShift = { ctrlKey: true, shiftKey: true };

  test('groups, ungroups, locks and changes the order, and says so', () => {
    const { announced, board, press } = setup([rectangle, ellipse, { ...sticky, z: 5 }]);
    const values = (key: 'groupId' | 'locked' | 'z') =>
      [...board.elements.values()].map((element) => element[key]);
    press('a', ctrl);
    press('g', ctrl);
    expect(new Set(values('groupId')).size).toBe(1);
    expect(announced()).toBe('Grouped 3 elements');
    press('G', ctrlShift);
    expect(values('groupId')).toEqual([null, null, null]);
    expect(announced()).toBe('Ungrouped 3 elements');
    press('L', ctrlShift);
    expect(values('locked')).toEqual([true, true, true]);
    expect(announced()).toBe('Locked 3 elements');
    press('L', ctrlShift);
    expect(values('locked')).toEqual([false, false, false]);
    expect(announced()).toBe('Unlocked 3 elements');
    act(() => screen.getByRole('listbox').focus());
    press('Home');
    press(']');
    expect(announced()).toBe('Brought to front');
    press(']');
    expect(announced()).toBe('Already in place');
    press('[');
    expect(announced()).toBe('Sent to back');
  });

  test('the browser does not get the keys, also when the command is disabled or for a viewer', () => {
    for (const readOnly of [false, true]) {
      const { engine, press } = setup([rectangle], readOnly);
      expect(press('g', ctrl).defaultPrevented).toBe(true);
      expect(press('G', ctrlShift).defaultPrevented).toBe(true);
      expect(press('L', ctrlShift).defaultPrevented).toBe(true);
      expect(engine.store.getState().grid).toBe(false);
      press('g');
      expect(engine.store.getState().grid).toBe(true);
      cleanup();
    }
  });

  test('commands do not exist for viewers', () => {
    const { engine } = setup([rectangle, ellipse], true);
    act(() => engine.selectAll());
    const arranging = COMMANDS.filter(({ id }) => id.startsWith('arrange-'));
    expect(arranging).toHaveLength(14);
    for (const command of arranging) {
      expect(command.edits).toBe(true);
      expect(isEnabled(command, engine.store.getState())).toBe(false);
    }
  });
});
