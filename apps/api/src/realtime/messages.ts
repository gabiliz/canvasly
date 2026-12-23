/** The binary messages of the WebSocket. See docs/contracts/collaboration.md. */
import { MESSAGE_AWARENESS, MESSAGE_SYNC } from '@canvasly/shared';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import {
  messageYjsSyncStep1,
  messageYjsSyncStep2,
  messageYjsUpdate,
  writeSyncStep1,
  writeSyncStep2,
  writeUpdate,
} from 'y-protocols/sync';
import type { Doc } from 'yjs';

export type ClientMessage =
  | { readonly type: 'syncStep1'; readonly stateVector: Uint8Array }
  /** Sync step 2 carries the same as an update. It is the answer to our step 1. */
  | { readonly type: 'syncStep2' | 'update'; readonly update: Uint8Array }
  | { readonly type: 'awareness'; readonly update: Uint8Array };

/** Throws when the message is malformed. */
export function parseMessage(data: Uint8Array): ClientMessage {
  const decoder = decoding.createDecoder(data);
  const type = decoding.readVarUint(decoder);
  if (type === MESSAGE_AWARENESS)
    return { type: 'awareness', update: decoding.readVarUint8Array(decoder) };
  if (type !== MESSAGE_SYNC) throw new Error('Unknown message type');
  const step = decoding.readVarUint(decoder);
  if (step === messageYjsSyncStep1)
    return { type: 'syncStep1', stateVector: decoding.readVarUint8Array(decoder) };
  if (step !== messageYjsSyncStep2 && step !== messageYjsUpdate)
    throw new Error('Unknown sync message type');
  const update = decoding.readVarUint8Array(decoder);
  return { type: step === messageYjsSyncStep2 ? 'syncStep2' : 'update', update };
}

export const syncStep1Message = (doc: Doc) =>
  encode(MESSAGE_SYNC, (encoder) => writeSyncStep1(encoder, doc));
export const syncStep2Message = (doc: Doc, stateVector: Uint8Array) =>
  encode(MESSAGE_SYNC, (encoder) => writeSyncStep2(encoder, doc, stateVector));
export const updateMessage = (update: Uint8Array) =>
  encode(MESSAGE_SYNC, (encoder) => writeUpdate(encoder, update));
export const awarenessMessage = (update: Uint8Array) =>
  encode(MESSAGE_AWARENESS, (encoder) => encoding.writeVarUint8Array(encoder, update));

function encode(type: number, write: (encoder: encoding.Encoder) => void): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, type);
  write(encoder);
  return encoding.toUint8Array(encoder);
}

export interface AwarenessEntry {
  readonly clientId: number;
  readonly clock: number;
  readonly state: unknown;
}

/**
 * `y-protocols` can only apply an awareness update as a whole. The server has to look at each state
 * first, so it reads and writes the same format here. Throws when the update is malformed.
 */
export function decodeAwareness(update: Uint8Array): AwarenessEntry[] {
  const decoder = decoding.createDecoder(update);
  const entries: AwarenessEntry[] = [];
  for (let left = decoding.readVarUint(decoder); left > 0; left -= 1)
    entries.push({
      clientId: decoding.readVarUint(decoder),
      clock: decoding.readVarUint(decoder),
      state: JSON.parse(decoding.readVarString(decoder)),
    });
  return entries;
}

export function encodeAwareness(entries: readonly AwarenessEntry[]): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, entries.length);
  for (const { clientId, clock, state } of entries) {
    encoding.writeVarUint(encoder, clientId);
    encoding.writeVarUint(encoder, clock);
    encoding.writeVarString(encoder, JSON.stringify(state));
  }
  return encoding.toUint8Array(encoder);
}
