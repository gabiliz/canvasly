import { onTestFinished, vi } from 'vitest';

/** jsdom has no layout or 2D context. This gives canvases a size and records what they draw. */
export function stubCanvas({ width, height }: { width: number; height: number }) {
  const context = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    ellipse: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    clip: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    // Every character is 10 wide, so tests can count.
    measureText: (text: string) => ({
      width: text.length * 10,
      fontBoundingBoxAscent: 16,
      fontBoundingBoxDescent: 4,
    }),
    stroke: vi.fn(),
    setLineDash: vi.fn(),
  };
  const prototype = HTMLCanvasElement.prototype;
  vi.spyOn(prototype, 'getContext').mockReturnValue(context as unknown as null);
  vi.spyOn(prototype, 'clientWidth', 'get').mockReturnValue(width);
  vi.spyOn(prototype, 'clientHeight', 'get').mockReturnValue(height);
  prototype.setPointerCapture = vi.fn();
  vi.stubGlobal(
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      quadraticCurveTo() {}
      bezierCurveTo() {}
      closePath() {}
    },
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => new EventTarget());
  onTestFinished(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  return context;
}
