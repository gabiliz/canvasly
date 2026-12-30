import { createEncoder, toUint8Array, writeUint8Array, writeVarUint } from 'lib0/encoding';
import * as Y from 'yjs';

type Decoded = ReturnType<typeof Y.decodeUpdate>;
type Struct = Decoded['structs'][number];

/** More than the numbers in front of the changes of one client take. */
const HEADER_BYTES = 32;

/**
 * Divides a Yjs update into several, which have the same effect when they are applied in this order.
 * Yjs has no function for it, only for the opposite. They have at most `maxBytes`, unless a single
 * change is larger. Each one can be applied when the ones before it were, because the server drops
 * what depends on something that it does not have.
 */
export function splitUpdate(update: Uint8Array, maxBytes: number): Uint8Array[] {
  const { structs, ds } = Y.decodeUpdate(update);
  const parts: Uint8Array[] = [];
  const deletions = encodeDeletions(ds);
  let part = new Part();
  const finish = (end: Uint8Array) => {
    parts.push(part.encode(end));
    part = new Part();
  };
  for (const struct of inOrder(structs)) {
    const encoder = new Y.UpdateEncoderV1();
    struct.write(encoder, 0);
    const bytes = encoder.toUint8Array();
    if (!part.fits(struct, bytes.length, maxBytes)) finish(NO_DELETIONS);
    part.add(struct, bytes);
  }
  // At the end, when everything that was deleted is there.
  if (part.bytes > 0 && part.bytes + deletions.length > maxBytes) finish(NO_DELETIONS);
  finish(deletions);
  return parts;
}

const NO_DELETIONS = new Uint8Array([0]);

/** The changes of one client that follow each other. */
interface Run {
  readonly clock: number;
  end: number;
  readonly structs: Uint8Array[];
}

class Part {
  bytes = 0;
  readonly #runs = new Map<number, Run>();

  fits({ id }: Struct, bytes: number, maxBytes: number): boolean {
    const run = this.#runs.get(id.client);
    // The format has no place for two runs of one client.
    if (run && run.end !== id.clock) return false;
    return this.bytes === 0 || this.bytes + bytes + (run ? 0 : HEADER_BYTES) <= maxBytes;
  }

  add({ id, length }: Struct, bytes: Uint8Array): void {
    let run = this.#runs.get(id.client);
    if (!run) {
      run = { clock: id.clock, end: id.clock, structs: [] };
      this.#runs.set(id.client, run);
      this.bytes += HEADER_BYTES;
    }
    run.structs.push(bytes);
    run.end += length;
    this.bytes += bytes.length;
  }

  /** As `encodeStateAsUpdate` does. */
  encode(deletions: Uint8Array): Uint8Array {
    const encoder = createEncoder();
    writeVarUint(encoder, this.#runs.size);
    for (const [client, { clock, structs }] of this.#runs) {
      writeVarUint(encoder, structs.length);
      writeVarUint(encoder, client);
      writeVarUint(encoder, clock);
      for (const struct of structs) writeUint8Array(encoder, struct);
    }
    writeUint8Array(encoder, deletions);
    return toUint8Array(encoder);
  }
}

function encodeDeletions({ clients }: Decoded['ds']): Uint8Array {
  const encoder = createEncoder();
  writeVarUint(encoder, clients.size);
  for (const [client, ranges] of clients) {
    writeVarUint(encoder, client);
    writeVarUint(encoder, ranges.length);
    for (const { clock, len } of ranges) {
      writeVarUint(encoder, clock);
      writeVarUint(encoder, len);
    }
  }
  return toUint8Array(encoder);
}

/**
 * An update has all the changes of one client, then those of the next. Here each change comes after
 * the ones that it depends on. The same person is another client after a reload, so what they did
 * then can depend on what they did before.
 */
function* inOrder(structs: readonly Struct[]): Generator<Struct> {
  const waiting = new Map<number, Struct[]>();
  for (const struct of structs) {
    // Only says that something is missing.
    if (struct instanceof Y.Skip) continue;
    const { client } = struct.id;
    const queue = waiting.get(client);
    if (queue) queue.push(struct);
    else waiting.set(client, [struct]);
  }
  // The next one is at the end, where it is fast to take.
  for (const queue of waiting.values()) queue.reverse();
  const isReady = (struct: Struct) =>
    dependenciesOf(struct).every(({ client, clock }) => {
      const next = client === struct.id.client ? undefined : waiting.get(client)?.at(-1);
      return !next || clock < next.id.clock;
    });
  let found = true;
  while (found) {
    found = false;
    for (const queue of waiting.values()) {
      for (let next = queue.at(-1); next && isReady(next); next = queue.at(-1)) {
        queue.pop();
        found = true;
        yield next;
      }
    }
  }
  // Nothing should be left, but losing a change without a word would be worse than sending it.
  for (const queue of waiting.values()) yield* queue.reverse();
}

function dependenciesOf(struct: Struct): Y.ID[] {
  if (!(struct instanceof Y.Item)) return [];
  const { origin, rightOrigin, parent } = struct;
  return [origin, rightOrigin, parent].filter((id) => id instanceof Y.ID);
}
