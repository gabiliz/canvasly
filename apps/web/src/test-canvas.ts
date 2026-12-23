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
    fill: vi.fn(),
    stroke: vi.fn(),
  };
  const prototype = HTMLCanvasElement.prototype;
  vi.spyOn(prototype, 'getContext').mockReturnValue(context as unknown as null);
  vi.spyOn(prototype, 'clientWidth', 'get').mockReturnValue(width);
  vi.spyOn(prototype, 'clientHeight', 'get').mockReturnValue(height);
  prototype.setPointerCapture = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  onTestFinished(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  return context;
}
