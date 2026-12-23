import { CLOSE_CODES, MAX_MESSAGE_BYTES, MESSAGE_AWARENESS, MESSAGE_SYNC } from '@canvasly/shared';
import { createDecoder, readVarUint, readVarUint8Array } from 'lib0/decoding';
import {
  createEncoder,
  type Encoder,
  toUint8Array,
  writeVarUint,
  writeVarUint8Array,
} from 'lib0/encoding';
import {
  type Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import {
  messageYjsSyncStep1,
  messageYjsSyncStep2,
  readSyncMessage,
  writeSyncStep1,
  writeUpdate,
} from 'y-protocols/sync';
import * as Y from 'yjs';
import { createStore, type StoreApi } from 'zustand/vanilla';

const MIN_BACKOFF = 500;
const MAX_BACKOFF = 30_000;
/** Connected for this long, the next problem is a new one and waits little again. */
const STABLE_AFTER = 10_000;
/** The server is asking for less, so skip the short waits. */
const RATE_LIMITED_ATTEMPT = 3;
/**
 * At most 20 rounds per second, each with one document message and one awareness message. With the
 * confirmations below that is 44 messages, and the server closes the connection at about 60.
 */
const SEND_INTERVAL = 50;
const CONFIRM_DELAY = 250;
/** Browsers can take minutes to notice a dead connection, and show no pings to JavaScript. */
const SILENCE_LIMIT = 30_000;
/** What `ws` closes with when a message is over `MAX_MESSAGE_BYTES`. */
const MESSAGE_TOO_BIG = 1009;
/** Leaves room for the headers around the updates. */
const MAX_BATCH_BYTES = MAX_MESSAGE_BYTES - 1_024;

export type ConnectionStatus =
  | 'connecting'
  | 'connected'
  /** The connection was lost and it is trying again. */
  | 'reconnecting'
  /** The same, and the browser says there is no network. */
  | 'offline'
  /** The server refuses the edits for their size, and would do it again. It stopped trying. */
  | 'tooBig'
  /** The board was left, and this will not connect again. */
  | 'closed';

export interface ConnectionState {
  readonly status: ConnectionStatus;
  /** The board has been loaded at least once. */
  readonly loaded: boolean;
  /** Some edits have not reached the server. */
  readonly unsaved: boolean;
}

interface ProviderOptions {
  readonly url: string;
  readonly doc: Y.Doc;
  readonly awareness: Awareness;
  /** The server ignores document changes from viewers, so they are not sent. */
  readonly canEdit: boolean;
  /** Resolves to whether the user is still signed in. */
  readonly refreshSession: () => Promise<boolean>;
  readonly onAccessChanged: () => void;
}

/**
 * Keeps a Yjs document and its awareness in sync with the server, and connects again by itself. See
 * "WebSocket" in docs/contracts/collaboration.md.
 */
export class Provider {
  readonly store: StoreApi<ConnectionState>;
  readonly #options: ProviderOptions;
  readonly #abort = new AbortController();
  #socket: WebSocket | null = null;
  #attempt = 0;
  #refreshed = false;
  #reconnectTimer: Timer;
  #stableTimer: Timer;
  #silenceTimer: Timer;
  #sendTimer: Timer;
  #confirmTimer: Timer;
  #lastSend = Number.NEGATIVE_INFINITY;

  /** Whether this connection told the server what it was missing. Updates only make sense after. */
  #caughtUp = false;
  #updates: Uint8Array[] = [];
  #awarenessChanged = false;

  // The protocol does not confirm updates. But messages stay in order, so when the server answers a
  // sync step 1, it already has everything that was sent before. These count edits.
  #edits = 0;
  #sent = 0;
  #confirmed = 0;
  /** What each step 1 without an answer will confirm. */
  #questions: number[] = [];

  constructor(options: ProviderOptions) {
    this.#options = options;
    this.store = createStore<ConnectionState>(() => ({
      status: navigator.onLine ? 'connecting' : 'offline',
      loaded: false,
      unsaved: false,
    }));
    options.doc.on('update', this.#onDocUpdate);
    options.awareness.on('update', this.#onAwarenessUpdate);
    const { signal } = this.#abort;
    window.addEventListener('online', () => this.#onOnline(), { signal });
    window.addEventListener('offline', () => this.#onOffline(), { signal });
    // Not right now, because React's strict mode mounts everything twice.
    this.#reconnectTimer = setTimeout(() => this.#connect());
  }

  destroy(): void {
    this.#send();
    clearTimeout(this.#reconnectTimer);
    this.#disconnect();
    this.store.setState({ status: 'closed', unsaved: false });
    this.#abort.abort();
    this.#options.doc.off('update', this.#onDocUpdate);
    this.#options.awareness.off('update', this.#onAwarenessUpdate);
  }

  // Connection

  #connect(): void {
    clearTimeout(this.#reconnectTimer);
    this.#disconnect();
    const socket = new WebSocket(this.#options.url);
    socket.binaryType = 'arraybuffer';
    this.#socket = socket;
    socket.onopen = () => this.#onOpen();
    socket.onmessage = ({ data }) => {
      this.#watchSilence();
      if (data instanceof ArrayBuffer) this.#onMessage(new Uint8Array(data));
    };
    // An error is always followed by a close.
    socket.onclose = ({ code }) => this.#onClose(code);
    this.#watchSilence();
  }

  /** Forgets the connection at once, because a dead one can take long to close. */
  #disconnect(): void {
    for (const timer of [
      this.#stableTimer,
      this.#silenceTimer,
      this.#sendTimer,
      this.#confirmTimer,
    ])
      clearTimeout(timer);
    this.#sendTimer = undefined;
    this.#confirmTimer = undefined;
    this.#caughtUp = false;
    this.#updates = [];
    this.#questions = [];
    // What was on its way may be lost, so it counts as sent again only after catching up.
    this.#sent = this.#confirmed;
    const socket = this.#socket;
    if (!socket) return;
    this.#socket = null;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.close();
    this.#forgetOthers();
  }

  #forgetOthers(): void {
    const { awareness } = this.#options;
    const others = [...awareness.meta.keys()].filter((id) => id !== awareness.clientID);
    removeAwarenessStates(awareness, others, this);
    // Otherwise the same states would look old when the next connection sends them again.
    for (const id of others) awareness.meta.delete(id);
  }

  #reconnectLater(): void {
    this.#disconnect();
    const wait = Math.min(MIN_BACKOFF * 2 ** this.#attempt, MAX_BACKOFF);
    this.#attempt++;
    clearTimeout(this.#reconnectTimer);
    // The jitter keeps everyone from coming back at the same moment after the server restarts.
    this.#reconnectTimer = setTimeout(() => this.#connect(), wait * (0.5 + Math.random() / 2));
    this.#showLost();
  }

  #showLost(): void {
    const { loaded } = this.store.getState();
    this.store.setState({
      status: !navigator.onLine ? 'offline' : loaded ? 'reconnecting' : 'connecting',
    });
  }

  get #stopped(): boolean {
    const { status } = this.store.getState();
    return status === 'closed' || status === 'tooBig';
  }

  #onOffline(): void {
    if (!this.#stopped) this.#reconnectLater();
  }

  #onOnline(): void {
    if (this.#stopped) return;
    this.#attempt = 0;
    this.#connect();
    this.#showLost();
  }

  #onClose(code: number): void {
    switch (code) {
      case MESSAGE_TOO_BIG:
        // Connecting again would send the same edits in one message.
        this.#disconnect();
        this.store.setState({ status: 'tooBig', unsaved: true });
        return;
      case CLOSE_CODES.unauthenticated:
        void this.#refresh();
        return;
      case CLOSE_CODES.rateLimited:
        this.#attempt = Math.max(this.#attempt, RATE_LIMITED_ATTEMPT);
        break;
    }
    this.#reconnectLater();
    // Still reconnects, because the page may find the same role as before and change nothing: access
    // can be removed and given back before it looks. When it is really gone, the page closes this.
    if (code === CLOSE_CODES.accessChanged || code === CLOSE_CODES.notFound)
      this.#options.onAccessChanged();
  }

  /** Once per connection. If the new token is refused too, the page has to find out why. */
  async #refresh(): Promise<void> {
    this.#disconnect();
    this.#showLost();
    let refused = this.#refreshed;
    if (!refused) {
      this.#refreshed = true;
      try {
        refused = !(await this.#options.refreshSession());
      } catch {
        // No answer does not mean signed out, so try all of it again.
        this.#refreshed = false;
      }
    }
    // Something else happened meanwhile: destroyed, or already connecting again.
    if (this.#socket || this.#stopped) return;
    this.#reconnectLater();
    if (refused) this.#options.onAccessChanged();
  }

  /** Asks when it has been quiet, and gives up when nothing answers. */
  #watchSilence(): void {
    clearTimeout(this.#silenceTimer);
    this.#silenceTimer = setTimeout(() => {
      if (this.store.getState().status !== 'connected' || this.#questions.length > 0) {
        this.#reconnectLater();
        return;
      }
      this.#ask();
      this.#watchSilence();
    }, SILENCE_LIMIT);
  }

  // Receiving

  #onOpen(): void {
    const { awareness } = this.#options;
    this.#ask();
    // Others ignore a state that is not newer than when the server said that this client left.
    // It says so with the last clock or the next one, so go past both.
    for (let i = 0; i < 2; i++) awareness.setLocalState(awareness.getLocalState());
  }

  #onMessage(message: Uint8Array): void {
    try {
      const decoder = createDecoder(message);
      const type = readVarUint(decoder);
      if (type === MESSAGE_AWARENESS)
        applyAwarenessUpdate(this.#options.awareness, readVarUint8Array(decoder), this);
      if (type !== MESSAGE_SYNC) return;
      const answer = startMessage(MESSAGE_SYNC);
      const step = readSyncMessage(decoder, answer, this.#options.doc, this);
      if (step === messageYjsSyncStep1) this.#catchUp(answer);
      if (step === messageYjsSyncStep2) this.#onAnswer();
    } catch (error) {
      console.warn('Ignored a message that could not be read', error);
    }
  }

  /** The answer has all the edits that the server is missing, also those made while disconnected. */
  #catchUp(answer: Encoder): void {
    if (!this.#options.canEdit) return;
    this.#updates = [];
    this.#socket?.send(toUint8Array(answer));
    this.#caughtUp = true;
    this.#sent = this.#edits;
    this.#confirmLater();
  }

  #onAnswer(): void {
    this.#confirmed = Math.max(this.#confirmed, this.#questions.shift() ?? 0);
    const { status } = this.store.getState();
    if (status !== 'connected') {
      this.#refreshed = false;
      this.#stableTimer = setTimeout(() => {
        this.#attempt = 0;
      }, STABLE_AFTER);
    }
    this.store.setState({
      status: 'connected',
      loaded: true,
      unsaved: this.#confirmed < this.#edits,
    });
    this.#confirmLater();
  }

  // Sending

  readonly #onDocUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === this || !this.#options.canEdit) return;
    this.#edits++;
    this.store.setState({ unsaved: true });
    if (!this.#caughtUp) return;
    this.#updates.push(update);
    this.#sendSoon();
  };

  readonly #onAwarenessUpdate = (changes: Record<'added' | 'updated' | 'removed', number[]>) => {
    const { clientID } = this.#options.awareness;
    // Also when the server says that this client left, because it did not.
    if (!Object.values(changes).some((ids) => ids.includes(clientID))) return;
    this.#awarenessChanged = true;
    this.#sendSoon();
  };

  /** At once after a quiet moment, and otherwise with whatever else happens in the interval. */
  #sendSoon(): void {
    if (this.#socket?.readyState !== WebSocket.OPEN || this.#sendTimer !== undefined) return;
    const wait = this.#lastSend + SEND_INTERVAL - performance.now();
    if (wait <= 0) this.#send();
    else this.#sendTimer = setTimeout(() => this.#send(), wait);
  }

  #send(): void {
    clearTimeout(this.#sendTimer);
    this.#sendTimer = undefined;
    const socket = this.#socket;
    if (socket?.readyState !== WebSocket.OPEN) return;
    this.#lastSend = performance.now();

    const batch = this.#nextBatch();
    if (batch.length > 0) {
      const encoder = startMessage(MESSAGE_SYNC);
      writeUpdate(encoder, Y.mergeUpdates(batch));
      socket.send(toUint8Array(encoder));
      if (this.#updates.length > 0) this.#sendSoon();
      else {
        this.#sent = this.#edits;
        this.#confirmLater();
      }
    }

    const { awareness } = this.#options;
    if (this.#awarenessChanged && awareness.getLocalState()) {
      const encoder = startMessage(MESSAGE_AWARENESS);
      writeVarUint8Array(encoder, encodeAwarenessUpdate(awareness, [awareness.clientID]));
      socket.send(toUint8Array(encoder));
      this.#awarenessChanged = false;
    }
  }

  /** As many of the waiting updates as fit in one message, and at least one. */
  #nextBatch(): Uint8Array[] {
    let bytes = 0;
    let count = 0;
    for (const update of this.#updates) {
      bytes += update.length;
      if (count > 0 && bytes > MAX_BATCH_BYTES) break;
      count++;
    }
    return this.#updates.splice(0, count);
  }

  #confirmLater(): void {
    if (this.#sent <= this.#confirmed || this.#questions.length > 0) return;
    this.#confirmTimer ??= setTimeout(() => {
      this.#confirmTimer = undefined;
      this.#ask();
    }, CONFIRM_DELAY);
  }

  /** Sends sync step 1. */
  #ask(): void {
    const encoder = startMessage(MESSAGE_SYNC);
    writeSyncStep1(encoder, this.#options.doc);
    this.#questions.push(this.#sent);
    this.#socket?.send(toUint8Array(encoder));
  }
}

type Timer = ReturnType<typeof setTimeout> | undefined;

function startMessage(type: number): Encoder {
  const encoder = createEncoder();
  writeVarUint(encoder, type);
  return encoder;
}
