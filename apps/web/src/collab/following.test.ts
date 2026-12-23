import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { BoardDocument } from '../canvas/document.ts';
import { CanvasEngine } from '../canvas/engine.ts';
import { stubCanvas } from '../test-canvas.ts';
import { rectangle } from '../test-elements.ts';
import { showCursors } from './cursors.ts';
import { Following } from './following.ts';
import { type Person, Presence } from './presence.ts';

const ANA = { id: '5b1f8a52-6c1e-4b8e-9d4c-2f1f3f0e7a11', name: 'Ana' };
const BRUNO = { id: 'c0a1b2c3-1111-4222-8333-444455556666', name: 'Bruno' };
const CAIO = { id: 'd0a1b2c3-1111-4222-8333-444455556666', name: 'Caio' };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Messages take time, so people can act on old news, as in real life. */
const LATENCY = 40;

function connect(users: readonly { id: string; name: string }[]) {
  const context = stubCanvas({ width: 800, height: 600 });
  let messages = 0;
  const clients = users.map((user) => {
    const awareness = new Awareness(new Y.Doc());
    const presence = new Presence(awareness, user);
    const overlay = document.createElement('canvas');
    const layers = { root: overlay, scene: document.createElement('canvas'), overlay };
    const engine = new CanvasEngine(new BoardDocument([rectangle]), layers);
    return { awareness, engine, overlay, presence, user };
  });
  const relay = (from: Awareness) =>
    from.on('update', (_: unknown, origin: unknown) => {
      if (origin === 'net') return;
      messages++;
      const update = encodeAwarenessUpdate(from, [from.clientID]);
      setTimeout(() => {
        for (const { awareness } of clients)
          if (awareness !== from) applyAwarenessUpdate(awareness, update, 'net');
      }, LATENCY);
    });
  for (const { awareness } of clients) relay(awareness);
  const people = clients.map((client) => {
    const following = new Following(client.engine, client.presence);
    const follow = (user: { id: string }) => {
      const person = client.presence.people.getState().find(({ id }) => id === user.id);
      following.follow(person as Person);
    };
    return { ...client, follow, following };
  });
  vi.advanceTimersByTime(LATENCY);
  onTestFinished(() => {
    for (const { awareness, engine, following } of people) {
      following.destroy();
      engine.destroy();
      awareness.destroy();
    }
  });
  const countMessages = (duration: number) => {
    messages = 0;
    vi.advanceTimersByTime(duration);
    return messages;
  };
  const view = (index: number) => people[index]?.engine.view;
  return { context, countMessages, people, view };
}

/** Enough to get the news and finish the movement. */
const settle = () => vi.advanceTimersByTime(3_000);

type People = ReturnType<typeof connect>['people'];
const pair = (people: People) => people as [People[number], People[number]];

test('following shows the same middle and zoom, and keeps up', () => {
  const { people, view } = connect([ANA, BRUNO]);
  const [ana, bruno] = pair(people);
  bruno.engine.showView({ x: 1_000, y: 500, zoom: 2 });
  vi.advanceTimersByTime(LATENCY);
  ana.follow(BRUNO);
  settle();
  expect(view(0)).toEqual({ x: 1_000, y: 500, zoom: 2 });
  bruno.engine.zoomBy(2);
  settle();
  expect(view(0)?.zoom).toBe(4);
  expect(ana.following.person.getState()?.name).toBe('Bruno');
});

test('moving the camera stops it', () => {
  const { people, view } = connect([ANA, BRUNO]);
  const [ana, bruno] = pair(people);
  ana.follow(BRUNO);
  settle();
  ana.overlay.dispatchEvent(new WheelEvent('wheel', { deltaX: 30, cancelable: true }));
  expect(ana.following.person.getState()).toBeNull();
  const before = view(0);
  bruno.engine.zoomBy(2);
  settle();
  expect(view(0)).toEqual(before);
});

test('it stops when they leave', () => {
  const { people } = connect([ANA, BRUNO]);
  const [ana, bruno] = pair(people);
  ana.follow(BRUNO);
  bruno.awareness.setLocalState(null);
  vi.advanceTimersByTime(LATENCY);
  expect(ana.following.person.getState()).toBeNull();
  expect(ana.presence.people.getState()).toHaveLength(1);
});

test('two people who follow each other at the same moment settle', () => {
  const { countMessages, people } = connect([ANA, BRUNO]);
  const [ana, bruno] = pair(people);
  ana.engine.showView({ x: 0, y: 0, zoom: 1 });
  bruno.engine.showView({ x: 1_000, y: 500, zoom: 2 });
  vi.advanceTimersByTime(LATENCY);
  ana.follow(BRUNO);
  bruno.follow(ANA);
  settle();
  expect(ana.following.person.getState()?.name).toBe('Bruno');
  expect(bruno.following.person.getState()?.name).toBe('Ana');
  expect(countMessages(5_000)).toBe(0);
});

test('three people who follow each other in a circle settle, and one can lead again', () => {
  const { countMessages, people, view } = connect([ANA, BRUNO, CAIO]);
  people.forEach(({ engine }, index) => {
    engine.showView({ x: index * 1_000, y: 0, zoom: 1 + index });
  });
  vi.advanceTimersByTime(LATENCY);
  people.forEach(({ follow }, index) => {
    follow([BRUNO, CAIO, ANA][index] ?? ANA);
  });
  settle();
  expect(countMessages(5_000)).toBe(0);

  // Moving stops Ana, Caio follows Ana and Bruno follows Caio.
  people[0]?.engine.zoomToFit();
  settle();
  expect(view(2)).toEqual(view(0));
  expect(view(1)).toEqual(view(0));
});

test('one person with two tabs is listed once, and the tab in use is followed', () => {
  const { people, view } = connect([ANA, BRUNO, BRUNO]);
  const [ana] = pair(people);
  expect(ana.presence.people.getState().map(({ name }) => name)).toEqual(['Ana', 'Bruno']);
  ana.follow(BRUNO);
  people[2]?.engine.showView({ x: 2_000, y: 0, zoom: 1 });
  settle();
  expect(view(0)?.x).toBe(2_000);
  people[1]?.engine.showView({ x: 1_000, y: 0, zoom: 1 });
  settle();
  expect(view(0)?.x).toBe(1_000);
  people[1]?.awareness.setLocalState(null);
  vi.advanceTimersByTime(LATENCY);
  expect(ana.presence.people.getState()).toHaveLength(2);
});

test('the list only changes when someone comes or goes, and ignores invalid states', () => {
  const { people } = connect([ANA, BRUNO]);
  const [ana, bruno] = pair(people);
  const listener = vi.fn();
  ana.presence.people.subscribe(listener);
  bruno.engine.zoomBy(2);
  vi.advanceTimersByTime(LATENCY);
  expect(listener).not.toHaveBeenCalled();
  bruno.awareness.setLocalState({ user: BRUNO, cursor: { x: 'left' }, view: null });
  vi.advanceTimersByTime(LATENCY);
  expect(ana.presence.people.getState()).toHaveLength(1);
});

test('a cursor glides to its last place, and never redraws the canvases', () => {
  const { context, people } = connect([ANA, BRUNO]);
  const [ana, bruno] = pair(people);
  const container = document.createElement('div');
  onTestFinished(showCursors(container, ana.engine, ana.presence));
  const move = (x: number, y: number) =>
    bruno.overlay.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y }));
  const position = () => (container.firstElementChild as HTMLElement | null)?.style.transform;

  // Both start with the rectangle in the middle, so screen positions match.
  move(100, 100);
  settle();
  expect(container.textContent).toBe('Bruno');
  expect(position()).toBe('translate(100px, 100px)');

  move(200, 100);
  settle();
  expect(position()).toBe('translate(200px, 100px)');
  move(300, 100);
  vi.advanceTimersByTime(LATENCY + 50);
  const x = Number(position()?.match(/[\d.]+/)?.[0]);
  expect(x).toBeGreaterThan(200);
  expect(x).toBeLessThan(300);

  // Bruno's own canvas is on the same stub and draws while hovering, so stop it first.
  bruno.engine.destroy();
  context.clearRect.mockClear();
  settle();
  expect(position()).toBe('translate(300px, 100px)');
  expect(context.clearRect).not.toHaveBeenCalled();

  ana.engine.showView({ ...ana.engine.view, x: ana.engine.view.x + 10 });
  settle();
  expect(position()).toBe('translate(290px, 100px)');

  bruno.awareness.setLocalState(null);
  vi.advanceTimersByTime(LATENCY);
  expect(container.children).toHaveLength(0);
});
