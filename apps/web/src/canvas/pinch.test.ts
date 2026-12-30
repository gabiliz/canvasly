import { describe, expect, test } from 'vitest';
import { Fingers } from './pinch.ts';

const at = (x: number, y = 0) => ({ x, y });

/** Two fingers, 100 pixels apart. */
function pinching(): Fingers {
  const fingers = new Fingers();
  fingers.down(1, at(100));
  fingers.down(2, at(200));
  return fingers;
}

describe('two fingers', () => {
  test('one finger is not a pinch, and the second one starts it', () => {
    const fingers = new Fingers();
    expect(fingers.down(1, at(100))).toBe(false);
    expect(fingers).toMatchObject({ count: 1, middle: null, pinched: false });
    expect(fingers.down(2, at(200))).toBe(true);
    expect(fingers).toMatchObject({ count: 2, middle: at(150), pinched: true });
  });

  test('give one move for everything since the last time', () => {
    const fingers = pinching();
    expect(fingers.take()).toBeNull();
    fingers.move(1, at(150));
    fingers.move(1, at(50, 10));
    fingers.move(2, at(250, 10));
    expect(fingers.take()).toEqual({
      from: at(150),
      to: at(150, 10),
      scale: expect.closeTo(2),
    });
    expect(fingers.take()).toBeNull();
  });

  test('at the same point, zoom only once they are apart', () => {
    const fingers = new Fingers();
    fingers.down(1, at(100));
    fingers.down(2, at(100));
    fingers.move(2, at(110));
    expect(fingers.take()).toEqual({ from: at(100), to: at(105), scale: 1 });
    fingers.move(2, at(148));
    expect(fingers.take()?.scale).toBe(2);
    fingers.move(2, at(100));
    expect(fingers.take()?.scale).toBe(0.5);
  });
});

describe('lifting', () => {
  test('one of the two ends the movement, and it is over when both are gone', () => {
    const fingers = pinching();
    fingers.up(1);
    fingers.move(2, at(500));
    expect(fingers.take()).toBeNull();
    expect(fingers).toMatchObject({ count: 1, pinched: true });
    fingers.up(2);
    expect(fingers).toMatchObject({ count: 0, pinched: false });
    expect(fingers.down(3, at(0))).toBe(false);
  });

  test('a finger that comes back pinches again, from where the other one is now', () => {
    const fingers = pinching();
    fingers.up(1);
    fingers.move(2, at(500));
    expect(fingers.down(3, at(300))).toBe(true);
    expect(fingers.middle).toEqual(at(400));
    expect(fingers.take()).toBeNull();
  });

  test('a finger that is not there changes nothing', () => {
    const fingers = pinching();
    fingers.move(9, at(0));
    fingers.up(9);
    expect(fingers.count).toBe(2);
    expect(fingers.has(9)).toBe(false);
  });

  test('clear forgets all of them', () => {
    const fingers = pinching();
    fingers.clear();
    expect(fingers).toMatchObject({ count: 0, middle: null, pinched: false });
  });
});

test('a third finger does not move the board, also when one of the two is lifted', () => {
  const fingers = pinching();
  expect(fingers.down(3, at(900))).toBe(false);
  fingers.move(3, at(0));
  expect(fingers.take()).toBeNull();
  fingers.up(1);
  fingers.move(3, at(700));
  expect(fingers.take()).toBeNull();
  fingers.up(2);
  expect(fingers.pinched).toBe(true);
  fingers.up(3);
  expect(fingers.pinched).toBe(false);
});
