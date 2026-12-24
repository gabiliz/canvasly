import { CLOSE_CODES } from '@canvasly/shared';
import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { createStore } from 'zustand/vanilla';
import { warnBeforeLeaving } from './leave-warning.ts';
import { type Access, Provider } from './provider.ts';
import { createPeer, stubServer } from './test-server.ts';

const ANA = { id: '5b1f8a52-6c1e-4b8e-9d4c-2f1f3f0e7a11', name: 'Ana' };
const EMPTY = { loaded: false, unsaved: false, refusal: null };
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

async function setup({ canEdit = true, connected = true } = {}) {
  const server = stubServer();
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  // As `Presence` does, until there is something valid to say.
  awareness.setLocalState(null);
  const checkAccess = vi.fn(async (): Promise<Access> => 'granted');
  const url = 'ws://localhost/ws/boards/1';
  const provider = new Provider({
    url,
    doc,
    awareness,
    canEdit,
    checkAccess,
  });
  provider.start(EMPTY);
  onTestFinished(() => {
    provider.destroy();
    doc.destroy();
  });
  await vi.advanceTimersByTimeAsync(0);
  // Of the first connection.
  checkAccess.mockClear();
  if (connected) server.accept();
  const state = () => provider.store.getState();
  const edit = (key: string) => doc.getMap('elements').set(key, key);
  const saved = () => Object.keys(server.doc.getMap('elements').toJSON()).sort();
  return { awareness, checkAccess, doc, edit, provider, saved, server, state };
}

/** Time until the next attempt, in milliseconds. */
async function timeToReconnect(sockets: readonly unknown[]): Promise<number> {
  const before = sockets.length;
  let waited = 0;
  while (sockets.length === before && waited < 60_000) {
    await vi.advanceTimersByTimeAsync(50);
    waited += 50;
  }
  return waited;
}

const goOffline = (offline: boolean) => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(!offline);
  window.dispatchEvent(new Event(offline ? 'offline' : 'online'));
};

describe('sync', () => {
  test('loads the board, sends edits and receives those of others', async () => {
    const { doc, edit, saved, server, state } = await setup({ connected: false });
    server.doc.getMap('elements').set('before', 1);
    expect(state()).toEqual({ status: 'connecting', loaded: false, unsaved: false, refusal: null });
    server.accept();
    expect(state()).toEqual({ status: 'connected', loaded: true, unsaved: false, refusal: null });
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

  test('edits made while disconnected are sent after reconnecting', async () => {
    const { edit, saved, server, state } = await setup();
    server.close(1006);
    expect(state().status).toBe('reconnecting');
    edit('one');
    edit('two');
    expect(state().unsaved).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    server.accept();
    expect(saved()).toEqual(['one', 'two']);
    // The first answer came before the server had them, so it does not count.
    expect(state()).toMatchObject({ status: 'connected', unsaved: true });
    vi.advanceTimersByTime(250);
    expect(state().unsaved).toBe(false);
  });

  test('an edit is unsaved until the server answers after it, also when it was lost on the way', async () => {
    const { edit, saved, server, state } = await setup();
    server.answers = false;
    edit('lost');
    vi.advanceTimersByTime(1_000);
    expect(state().unsaved).toBe(true);
    server.close(1006);
    server.answers = true;
    await vi.advanceTimersByTimeAsync(500);
    server.accept();
    expect(state().unsaved).toBe(true);
    vi.advanceTimersByTime(250);
    expect(state().unsaved).toBe(false);
    expect(saved()).toEqual(['lost']);
  });

  test('a viewer sends no document changes', async () => {
    const { server, edit, state } = await setup({ canEdit: false });
    edit('mine');
    vi.advanceTimersByTime(1_000);
    expect(server.received.map(({ kind }) => kind)).toEqual(['step 1']);
    expect(state()).toEqual({ status: 'connected', loaded: true, unsaved: false, refusal: null });
  });

  test('a message that cannot be read is ignored', async () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue();
    const { server, state } = await setup();
    server.send(new Uint8Array([1, 200]));
    server.send(new Uint8Array([0, 9]));
    server.send(new Uint8Array());
    expect(warn).toHaveBeenCalledTimes(3);
    expect(state().status).toBe('connected');
  });
});

describe('reconnecting', () => {
  test('waits longer each time, up to a limit', async () => {
    const { server } = await setup({ connected: false });
    const waits: number[] = [];
    while (waits.length < 9) {
      server.close(1006);
      waits.push(await timeToReconnect(server.sockets));
    }
    expect(waits).toEqual([500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
  });

  test('the jitter takes away up to half of the wait', async () => {
    const { server } = await setup();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    server.close(1006);
    expect(await timeToReconnect(server.sockets)).toBe(250);
  });

  test('only a stable connection makes the waits short again', async () => {
    const { server } = await setup();
    const waitAfter = async (connected: number) => {
      vi.advanceTimersByTime(connected);
      server.close(1006);
      const wait = await timeToReconnect(server.sockets);
      server.accept();
      return wait;
    };
    expect(await waitAfter(100)).toBe(500);
    expect(await waitAfter(100)).toBe(1_000);
    expect(await waitAfter(10_000)).toBe(500);
  });

  test('going offline drops the connection, and going online connects at once', async () => {
    const { server, state } = await setup();
    goOffline(true);
    expect(state().status).toBe('offline');
    expect(server.socket.readyState).toBe(3);
    await vi.advanceTimersByTimeAsync(500);
    const before = server.sockets.length;
    goOffline(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(server.sockets.length).toBe(before + 1);
    expect(state().status).toBe('reconnecting');
    server.accept();
    expect(state().status).toBe('connected');
  });

  test('gives up on a connection that stopped answering', async () => {
    const { server, state } = await setup();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(state().status).toBe('connected');
    server.answers = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state().status).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(500);
    expect(server.sockets).toHaveLength(2);
  });

  test('destroying it closes the connection for good, after sending the last edit', async () => {
    const { edit, provider, saved, server } = await setup();
    edit('one');
    edit('two');
    provider.destroy();
    expect(saved()).toEqual(['one', 'two']);
    expect(server.socket.readyState).toBe(3);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.sockets).toHaveLength(1);
  });

  test('mounting twice, as React does in strict mode, opens one connection', async () => {
    const { provider, server } = await setup();
    expect(server.sockets).toHaveLength(1);
    const again = new Provider({
      url: '',
      doc: new Y.Doc(),
      awareness: new Awareness(new Y.Doc()),
      canEdit: true,
      checkAccess: async () => 'granted',
    });
    again.start(EMPTY);
    again.destroy();
    vi.advanceTimersByTime(60_000);
    expect(server.sockets).toHaveLength(1);
    provider.destroy();
  });
});

describe('close codes', () => {
  test.each(['unauthenticated', 'accessChanged', 'notFound'] as const)(
    '%s checks the access and connects again, waiting longer each time',
    async (reason) => {
      const { checkAccess, edit, saved, server, state } = await setup();
      server.close(CLOSE_CODES[reason]);
      edit('meanwhile');
      expect(await timeToReconnect(server.sockets)).toBe(500);
      server.close(CLOSE_CODES[reason]);
      expect(await timeToReconnect(server.sockets)).toBe(1_000);
      expect(checkAccess).toHaveBeenCalledTimes(2);
      server.accept();
      expect(state()).toMatchObject({ status: 'connected', refusal: null });
      expect(saved()).toEqual(['meanwhile']);
    },
  );

  test('stops when the edits are too big, and they stay unsaved', async () => {
    const { edit, server, state } = await setup();
    edit('big');
    server.close(1009);
    edit('more');
    goOffline(true);
    goOffline(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state()).toEqual({ status: 'tooBig', loaded: true, unsaved: true, refusal: null });
    expect(server.sockets).toHaveLength(1);
  });

  test('rateLimited waits longer', async () => {
    const { server } = await setup();
    server.close(CLOSE_CODES.rateLimited);
    expect(await timeToReconnect(server.sockets)).toBe(4_000);
  });
});

describe('checking the access', () => {
  test.each(['signedOut', 'otherAccount', 'noAccess', 'viewOnly'] as const)(
    '%s keeps the edits here, and coming back to the tab checks at once',
    async (refusal) => {
      const { checkAccess, edit, saved, server, state } = await setup();
      checkAccess.mockResolvedValue(refusal);
      // As after any problem: the cookies can belong to someone else by now.
      server.close(1006);
      edit('mine');
      await vi.advanceTimersByTimeAsync(120_000);
      expect(server.sockets).toHaveLength(1);
      expect(state()).toMatchObject({ refusal, unsaved: true });

      checkAccess.mockResolvedValue('granted');
      window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(0);
      expect(server.sockets).toHaveLength(2);
      server.accept();
      vi.advanceTimersByTime(250);
      expect(state()).toMatchObject({ status: 'connected', refusal: null, unsaved: false });
      expect(saved()).toEqual(['mine']);
    },
  );

  test('finds out by itself, without the tab being used', async () => {
    const { checkAccess, server } = await setup();
    checkAccess.mockResolvedValueOnce('signedOut');
    server.close(CLOSE_CODES.unauthenticated);
    expect(await timeToReconnect(server.sockets)).toBe(1_500);
  });

  test('no answer is not a refusal, and does not connect either', async () => {
    const { checkAccess, server, state } = await setup();
    checkAccess.mockRejectedValueOnce(new Error('Network'));
    server.close(CLOSE_CODES.unauthenticated);
    await vi.advanceTimersByTimeAsync(500);
    expect(server.sockets).toHaveLength(1);
    expect(state().refusal).toBeNull();
    expect(await timeToReconnect(server.sockets)).toBe(1_000);
  });

  test('only the last check counts, and none after leaving the board', async () => {
    const { checkAccess, provider, server } = await setup();
    const answers: ((access: Access) => void)[] = [];
    checkAccess.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    server.close(1006);
    await vi.advanceTimersByTimeAsync(500);
    goOffline(true);
    goOffline(false);
    expect(answers).toHaveLength(2);
    answers[0]?.('granted');
    await vi.advanceTimersByTimeAsync(0);
    expect(server.sockets).toHaveLength(1);
    provider.destroy();
    answers[1]?.('granted');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.sockets).toHaveLength(1);
  });
});

describe('awareness', () => {
  test('is throttled, with document edits, and the last state arrives', async () => {
    const { awareness, edit, server } = await setup();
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

  test('nothing is sent before there is a state', async () => {
    const { server } = await setup({ connected: false });
    server.accept();
    vi.advanceTimersByTime(1_000);
    expect(server.count('awareness')).toBe(0);
  });

  test('after reconnecting, both sides see each other again without anyone moving', async () => {
    const { awareness, server } = await setup();
    awareness.setLocalState(STATE);
    vi.advanceTimersByTime(50);
    const bruno = createPeer(server, { ...ANA, name: 'Bruno' });
    bruno.move();
    expect(awareness.getStates().size).toBe(2);

    server.close(1006);
    expect(awareness.getStates().size).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    server.accept();
    bruno.resend();
    vi.advanceTimersByTime(50);
    expect(awareness.getStates().size).toBe(2);
    expect(server.clientStates).toEqual([STATE]);
  });
});

test('warns before leaving only while there are unsaved edits', async () => {
  const { edit, provider } = await setup();
  const unsent = createStore(() => false);
  provider.store.subscribe(({ unsaved }) => unsent.setState(unsaved, true));
  onTestFinished(warnBeforeLeaving(unsent));
  const isWarned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(isWarned()).toBe(false);
  edit('mine');
  expect(isWarned()).toBe(true);
  // Up to 50 ms to send it and 250 to ask whether it arrived.
  vi.advanceTimersByTime(300);
  expect(isWarned()).toBe(false);
});
