/** Others send 20 positions per second and screens show 60 or more, so the rest is made up. */
const TIME_CONSTANT = 50;

/** Covers the same share of the way in the same time, whatever the frame rate is. */
export function ease(from: number, to: number, elapsed: number): number {
  return to + (from - to) * Math.exp(-elapsed / TIME_CONSTANT);
}
