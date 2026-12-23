import { CLOSE_CODES } from '@canvasly/shared';
import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { warnBeforeLeaving } from './leave-warning.ts';
import { Provider } from './provider.ts';
import { createPeer, stubServer } from './test-server.ts';

const ANA = { id: '5b1f8a52-6c1e-4b8e-9d4c-2f1f3f0e7a11', name: 'Ana' };
const STATE = { user: ANA, cursor: null, view: { x: 0, y: 0, zoom: 1 } };

beforeEach(() => {
  vi.useFakeTimers();
  // The longest wait of each step, so the tests know when it is over.
  vi.spyOn(Math, 'random').mockReturnValue(1);
  return () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
});

function setup({ canEdit = true, connected = true } = {}) {
  const server = stubServer();
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  // As `Presence` does, until there is something valid to say.
  awareness.setLocalState(null);
  const refreshSession = vi.fn(async () => true);
  const onAccessChanged = vi.fn();
  const url = 'ws://localhost/ws/boards/1';
  const provider = new Provider({
    url,
    doc,
    awareness,
    canEdit,
    refreshSession,
    onAccessChanged,
  });
  onTestFinished(() => {
    provider.destroy();
    doc.destroy();
  });
  vi.advanceTimersByTime(0);
  if (connected) server.accept();
  const state = () => provider.store.getState();
  const edit = (key: string) => doc.getMap('elements').set(key, key);
  const saved = () => Object.keys(server.doc.getMap('elements').toJSON()).sort();
  return { awareness, doc, edit, onAccessChanged, provider, refreshSession, saved, server, state };
}

/** Time until the next attempt, in milliseconds. */
function timeToReconnect(sockets: readonly unknown[]): number {
  const before = sockets.length;
  let waited = 0;
  while (sockets.length === before && waited < 60_000) {
    vi.advanceTimersByTime(50);
    waited += 50;
  }
  return waited;
}

const goOffline = (offline: boolean) => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(!offline);
  window.dispatchEvent(new Event(offline ? 'offline' : 'online'));
};

describe('sync', () => {
  test('loads the board, sends edits and receives those of others', () => {
    const { doc, edit, saved, server, state } = setup({ connected: false });
    server.doc.getMap('elements').set('before', 1);
    expect(state()).toEqual({ status: 'connecting', loaded: false, unsaved: false });
    server.accept();
    expect(state()).toEqual({ status: 'connected', loaded: true, unsaved: false });
    expect(doc.getMap('elements').toJSON()).toEqual({ before: 1 });

    edit('mine');
    vi.advanceTimersByTime(50);
    expect(saved()).toEqual(['before', 'mine']);
    server.change((theirs) => theirs.getMap('elements').set('theirs', 2));
    expect(doc.getMap('elements').get('theirs')).toBe(2);
    vi.advanceTimersByTime(1_000);
    // What came from the server does not go back to it.
    expect(server.count('update')).toBe(1);
  });

  test('edits made while disconnected are sent after reconnecting', () => {
    const { edit, saved, server, state } = setup();
    server.close(1006);
    expect(state().status).toBe('reconnecting');
    edit('one');
    edit('two');
    expect(state().unsaved).toBe(true);
    vi.advanceTimersByTime(500);
    server.accept();
    expect(saved()).toEqual(['one', 'two']);
    // The first answer came before the server had them, so it does not count.
    expect(state()).toMatchObject({ status: 'connected', unsaved: true });
    vi.advanceTimersByTime(250);
    expect(state().unsaved).toBe(false);
  });

  test('an edit is unsaved until the server answers after it, also when it was lost on the way', () => {
    const { edit, saved, server, state } = setup();
    server.answers = false;
    edit('lost');
    vi.advanceTimersByTime(1_000);
    expect(state().unsaved).toBe(true);
    server.close(1006);
    server.answers = true;
    vi.advanceTimersByTime(500);
    server.accept();
    expect(state().unsaved).toBe(true);
    vi.advanceTimersByTime(250);
    expect(state().unsaved).toBe(false);
    expect(saved()).toEqual(['lost']);
  });

  test('a viewer sends no document changes', () => {
    const { server, edit, state } = setup({ canEdit: false });
    edit('mine');
    vi.advanceTimersByTime(1_000);
    expect(server.received.map(({ kind }) => kind)).toEqual(['step 1']);
    expect(state()).toEqual({ status: 'connected', loaded: true, unsaved: false });
  });

  test('a message that cannot be read is ignored', () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue();
    const { server, state } = setup();
    server.send(new Uint8Array([1, 200]));
    server.send(new Uint8Array([0, 9]));
    server.send(new Uint8Array());
    expect(warn).toHaveBeenCalledTimes(3);
    expect(state().status).toBe('connected');
  });
});

describe('reconnecting', () => {
  test('waits longer each time, up to a limit', () => {
    const { server } = setup({ connected: false });
    const waits = Array.from({ length: 9 }, () => {
      server.close(1006);
      return timeToReconnect(server.sockets);
    });
    expect(waits).toEqual([500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
  });

  test('the jitter takes away up to half of the wait', () => {
    const { server } = setup();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    server.close(1006);
    expect(timeToReconnect(server.sockets)).toBe(250);
  });

  test('only a stable connection makes the waits short again', () => {
    const { server } = setup();
    const waitAfter = (connected: number) => {
      vi.advanceTimersByTime(connected);
      server.close(1006);
      const wait = timeToReconnect(server.sockets);
      server.accept();
      return wait;
    };
    expect(waitAfter(100)).toBe(500);
    expect(waitAfter(100)).toBe(1_000);
    expect(waitAfter(10_000)).toBe(500);
  });

  test('going offline drops the connection, and going online connects at once', () => {
    const { server, state } = setup();
    goOffline(true);
    expect(state().status).toBe('offline');
    expect(server.socket.readyState).toBe(3);
    vi.advanceTimersByTime(500);
    const before = server.sockets.length;
    goOffline(false);
    expect(server.sockets.length).toBe(before + 1);
    expect(state().status).toBe('reconnecting');
    server.accept();
    expect(state().status).toBe('connected');
  });

  test('gives up on a connection that stopped answering', () => {
    const { server, state } = setup();
    vi.advanceTimersByTime(30_000);
    expect(state().status).toBe('connected');
    server.answers = false;
    vi.advanceTimersByTime(60_000);
    expect(state().status).toBe('reconnecting');
    vi.advanceTimersByTime(500);
    expect(server.sockets).toHaveLength(2);
  });

  test('destroying it closes the connection for good, after sending the last edit', () => {
    const { edit, provider, saved, server } = setup();
    edit('one');
    edit('two');
    provider.destroy();
    expect(saved()).toEqual(['one', 'two']);
    expect(server.socket.readyState).toBe(3);
    window.dispatchEvent(new Event('online'));
    vi.advanceTimersByTime(60_000);
    expect(server.sockets).toHaveLength(1);
  });

  test('mounting twice, as React does in strict mode, opens one connection', () => {
    const { provider, server } = setup();
    expect(server.sockets).toHaveLength(1);
    const again = new Provider({
      url: '',
      doc: new Y.Doc(),
      awareness: new Awareness(new Y.Doc()),
      canEdit: true,
      refreshSession: async () => true,
      onAccessChanged: () => {},
    });
    again.destroy();
    vi.advanceTimersByTime(60_000);
    expect(server.sockets).toHaveLength(1);
    provider.destroy();
  });
});

describe('close codes', () => {
  test('unauthenticated refreshes the session and connects again', async () => {
    const { onAccessChanged, refreshSession, server, state } = setup();
    server.close(CLOSE_CODES.unauthenticated);
    expect(state().status).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(500);
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(server.sockets).toHaveLength(2);
    server.accept();
    expect(state().status).toBe('connected');
    expect(onAccessChanged).not.toHaveBeenCalled();

    // A later one is a new problem.
    server.close(CLOSE_CODES.unauthenticated);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(refreshSession).toHaveBeenCalledTimes(2);
  });

  test('unauthenticated again with the new token tells the page and keeps trying', async () => {
    const { onAccessChanged, refreshSession, server, state } = setup({ connected: false });
    server.close(CLOSE_CODES.unauthenticated);
    await vi.advanceTimersByTimeAsync(500);
    server.close(CLOSE_CODES.unauthenticated);
    await vi.advanceTimersByTimeAsync(0);
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(onAccessChanged).toHaveBeenCalledTimes(1);
    expect(timeToReconnect(server.sockets)).toBe(1_000);
    server.accept();
    expect(state().status).toBe('connected');
  });

  test('tells the page when the user is signed out', async () => {
    const { onAccessChanged, provider, refreshSession, server } = setup();
    refreshSession.mockResolvedValue(false);
    server.close(CLOSE_CODES.unauthenticated);
    await vi.advanceTimersByTimeAsync(0);
    expect(onAccessChanged).toHaveBeenCalledTimes(1);
    // The page leaves the board.
    provider.destroy();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.sockets).toHaveLength(1);
  });

  test('a refresh that fails is not the same as being signed out', async () => {
    const { onAccessChanged, refreshSession, server } = setup();
    refreshSession.mockRejectedValueOnce(new Error('Network'));
    server.close(CLOSE_CODES.unauthenticated);
    await vi.advanceTimersByTimeAsync(500);
    server.close(CLOSE_CODES.unauthenticated);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(refreshSession).toHaveBeenCalledTimes(2);
    expect(server.sockets).toHaveLength(3);
    expect(onAccessChanged).not.toHaveBeenCalled();
  });

  test('a refresh that ends after leaving the board does nothing', async () => {
    const { onAccessChanged, provider, refreshSession, server } = setup();
    refreshSession.mockResolvedValue(false);
    server.close(CLOSE_CODES.unauthenticated);
    provider.destroy();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onAccessChanged).not.toHaveBeenCalled();
    expect(server.sockets).toHaveLength(1);
  });

  test.each(['accessChanged', 'notFound'] as const)(
    '%s tells the page and connects again, waiting longer each time',
    (reason) => {
      const { edit, onAccessChanged, saved, server } = setup();
      server.close(CLOSE_CODES[reason]);
      expect(onAccessChanged).toHaveBeenCalledTimes(1);
      expect(timeToReconnect(server.sockets)).toBe(500);
      server.close(CLOSE_CODES[reason]);
      edit('meanwhile');
      expect(timeToReconnect(server.sockets)).toBe(1_000);
      server.accept();
      expect(saved()).toEqual(['meanwhile']);
    },
  );

  test('stops when the edits are too big, and they stay unsaved', () => {
    const { edit, onAccessChanged, server, state } = setup();
    edit('big');
    server.close(1009);
    edit('more');
    goOffline(true);
    goOffline(false);
    vi.advanceTimersByTime(60_000);
    expect(state()).toEqual({ status: 'tooBig', loaded: true, unsaved: true });
    expect(server.sockets).toHaveLength(1);
    expect(onAccessChanged).not.toHaveBeenCalled();
  });

  test('rateLimited waits longer', () => {
    const { onAccessChanged, server } = setup();
    server.close(CLOSE_CODES.rateLimited);
    expect(timeToReconnect(server.sockets)).toBe(4_000);
    expect(onAccessChanged).not.toHaveBeenCalled();
  });
});

describe('awareness', () => {
  test('is throttled, with document edits, and the last state arrives', () => {
    const { awareness, edit, server } = setup();
    server.received.length = 0;
    for (let i = 1; i <= 400; i++) {
      awareness.setLocalState({ ...STATE, cursor: { x: i, y: 0 } });
      edit(`edit-${i}`);
      vi.advanceTimersByTime(5);
    }
    vi.advanceTimersByTime(50);
    // 2 seconds. Every window of one second has to be under the limit of 60.
    const busiest = Math.max(
      ...server.received.map(
        ({ at }) =>
          server.received.filter((other) => other.at >= at && other.at < at + 1_000).length,
      ),
    );
    expect(busiest).toBeLessThanOrEqual(50);
    expect(server.count('awareness')).toBeGreaterThan(35);
    expect(server.count('awareness')).toBeLessThanOrEqual(42);
    expect(server.clientStates).toMatchObject([{ cursor: { x: 400 } }]);
  });

  test('nothing is sent before there is a state', () => {
    const { server } = setup({ connected: false });
    server.accept();
    vi.advanceTimersByTime(1_000);
    expect(server.count('awareness')).toBe(0);
  });

  test('after reconnecting, both sides see each other again without anyone moving', () => {
    const { awareness, server } = setup();
    awareness.setLocalState(STATE);
    vi.advanceTimersByTime(50);
    const bruno = createPeer(server, { ...ANA, name: 'Bruno' });
    bruno.move();
    expect(awareness.getStates().size).toBe(2);

    server.close(1006);
    expect(awareness.getStates().size).toBe(1);
    vi.advanceTimersByTime(500);
    server.accept();
    bruno.resend();
    vi.advanceTimersByTime(50);
    expect(awareness.getStates().size).toBe(2);
    expect(server.clientStates).toEqual([STATE]);
  });
});

test('warns before leaving only while there are unsaved edits', () => {
  const { edit, provider } = setup();
  onTestFinished(warnBeforeLeaving(provider.store));
  const isWarned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(isWarned()).toBe(false);
  edit('mine');
  expect(isWarned()).toBe(true);
  // Up to 50 ms to send it and 250 to ask whether it arrived.
  vi.advanceTimersByTime(300);
  expect(isWarned()).toBe(false);
});
