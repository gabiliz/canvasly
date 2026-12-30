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
import { splitUpdate } from './split-update.ts';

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
/**
 * What does not fit in one message goes in parts of this size. It is well below the limit, so that on
 * a slow connection some of them arrive before `SILENCE_LIMIT`, and the next one goes on from there.
 */
const PART_BYTES = 1024 * 1024;

export type ConnectionStatus =
  | 'connecting'
  | 'connected'
  /** The connection was lost and it is trying again. */
  | 'reconnecting'
  /** The same, and the browser says there is no network. */
  | 'offline'
  /** The server refuses an edit for its size, and would do it again. It stopped trying. */
  | 'tooBig'
  /** The board was left, and this will not connect again. */
  | 'closed';

/** Why the edits of this user cannot be sent now. */
export type Refusal =
  | 'signedOut'
  /** Someone else signed in, and the edits must not be sent in their name. */
  | 'otherAccount'
  /** The board was deleted, or this user was removed from it. */
  | 'noAccess'
  /** This user was an editor and is now a viewer. */
  | 'viewOnly';

export type Access = 'granted' | Refusal;

export interface ConnectionState {
  readonly status: ConnectionStatus;
  /** The board has been loaded at least once. */
  readonly loaded: boolean;
  /** Some edits have not reached the server. */
  readonly unsaved: boolean;
  /** What the last check of the access found. It keeps checking, because it can change. */
  readonly refusal: Refusal | null;
}

interface ProviderOptions {
  readonly url: string;
  readonly doc: Y.Doc;
  readonly awareness: Awareness;
  /** The server ignores document changes from viewers, so they are not sent. */
  readonly canEdit: boolean;
  /** Rejects when there is no way to know, such as without a network. */
  readonly checkAccess: () => Promise<Access>;
}

/** What is known before the first connection. */
export interface Start {
  /** The document already has the board, from this device. */
  readonly loaded: boolean;
  /** Some of it may not have reached the server. */
  readonly unsaved: boolean;
  readonly refusal: Refusal | null;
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
  /** Counts the checks of the access, so only the answer to the last one matters. */
  #check = 0;
  #reconnectTimer: Timer;
  #stableTimer: Timer;
  #silenceTimer: Timer;
  #sendTimer: Timer;
  #confirmTimer: Timer;
  #lastSend = Number.NEGATIVE_INFINITY;

  /** Whether this connection told the server what it was missing. Updates only make sense after. */
  #caughtUp = false;
  /** What is left of an answer that did not fit in one message. The updates come after it. */
  #answerParts: Uint8Array[] = [];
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
      refusal: null,
    }));
  }

  /** What is in the document by now does not count as an edit. */
  start({ loaded, unsaved, refusal }: Start): void {
    if (this.#stopped) return;
    const { doc, awareness } = this.#options;
    if (unsaved) this.#edits++;
    this.store.setState({ loaded, unsaved, refusal });
    doc.on('update', this.#onDocUpdate);
    awareness.on('update', this.#onAwarenessUpdate);
    const { signal } = this.#abort;
    window.addEventListener('online', () => this.#onOnline(), { signal });
    window.addEventListener('offline', () => this.#onOffline(), { signal });
    window.addEventListener('focus', () => this.#onFocus(), { signal });
    // Not right now, because React's strict mode mounts everything twice.
    this.#reconnectTimer = setTimeout(() => void this.#reconnect());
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
    this.#answerParts = [];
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
    this.#check++;
    const wait = Math.min(MIN_BACKOFF * 2 ** this.#attempt, MAX_BACKOFF);
    this.#attempt++;
    clearTimeout(this.#reconnectTimer);
    // The jitter keeps everyone from coming back at the same moment after the server restarts.
    this.#reconnectTimer = setTimeout(
      () => void this.#reconnect(),
      wait * (0.5 + Math.random() / 2),
    );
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
    this.#reconnectLater();
    void this.#reconnect();
  }

  /** People who sign in again in another tab should not have to wait when they come back. */
  #onFocus(): void {
    if (this.#stopped || !this.store.getState().refusal) return;
    this.#attempt = 0;
    void this.#reconnect();
  }

  /** The other codes are about the access, which is checked anyway before connecting again. */
  #onClose(code: number): void {
    if (code === MESSAGE_TOO_BIG) {
      // A single edit that cannot be divided. Connecting again would send it again.
      this.#disconnect();
      this.store.setState({ status: 'tooBig', unsaved: true });
      return;
    }
    if (code === CLOSE_CODES.rateLimited)
      this.#attempt = Math.max(this.#attempt, RATE_LIMITED_ATTEMPT);
    this.#reconnectLater();
  }

  /**
   * The browser sends the cookies of whoever is signed in now, who may not be the person on this
   * page. So the page checks before every connection, also the first.
   */
  async #reconnect(): Promise<void> {
    clearTimeout(this.#reconnectTimer);
    this.#check++;
    const check = this.#check;
    let access: Access | null = null;
    try {
      access = await this.#options.checkAccess();
    } catch {
      // No answer says nothing about the access.
    }
    // Destroyed, or something else started over meanwhile.
    if (this.#stopped || check !== this.#check) return;
    if (access === 'granted') {
      this.store.setState({ refusal: null });
      this.#connect();
      return;
    }
    if (access) this.store.setState({ refusal: access });
    this.#reconnectLater();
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
    this.#answerParts = [];
    this.#caughtUp = true;
    const message = toUint8Array(answer);
    if (message.length > MAX_MESSAGE_BYTES) {
      this.#answerParts = splitUpdate(updateOf(message), PART_BYTES);
      this.#sendSoon();
      return;
    }
    this.#socket?.send(message);
    this.#sent = this.#edits;
    this.#confirmLater();
  }

  #onAnswer(): void {
    this.#confirmed = Math.max(this.#confirmed, this.#questions.shift() ?? 0);
    const { status } = this.store.getState();
    if (status !== 'connected') {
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
    if (update.length > MAX_BATCH_BYTES) this.#updates.push(...splitUpdate(update, PART_BYTES));
    else this.#updates.push(update);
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

    const message = this.#nextMessage();
    if (message) {
      socket.send(message);
      if (this.#answerParts.length > 0 || this.#updates.length > 0) this.#sendSoon();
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

  /** The next change of the document, or `null` when there is nothing to send. */
  #nextMessage(): Uint8Array<ArrayBuffer> | null {
    const encoder = startMessage(MESSAGE_SYNC);
    const part = this.#answerParts.shift();
    if (part) {
      // Still an answer. For an update that it could not use, the server would ask for all again.
      writeVarUint(encoder, messageYjsSyncStep2);
      writeVarUint8Array(encoder, part);
      return toUint8Array(encoder);
    }
    const batch = this.#nextBatch();
    if (batch.length === 0) return null;
    writeUpdate(encoder, Y.mergeUpdates(batch));
    return toUint8Array(encoder);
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

/** What is in a sync step 2, after the two numbers that say what it is. */
function updateOf(message: Uint8Array): Uint8Array {
  const decoder = createDecoder(message);
  readVarUint(decoder);
  readVarUint(decoder);
  return readVarUint8Array(decoder);
}

type Timer = ReturnType<typeof setTimeout> | undefined;

function startMessage(type: number): Encoder {
  const encoder = createEncoder();
  writeVarUint(encoder, type);
  return encoder;
}
