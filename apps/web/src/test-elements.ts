import type {
  ArrowElement,
  CanvasElement,
  EllipseElement,
  RectangleElement,
  StickyElement,
  TextElement,
} from '@canvasly/shared';

const box = { z: 0, x: 0, y: 0, width: 100, height: 50, rotation: 0 };
const colors = { fill: '#ffffff', stroke: '#000000' };

export const rectangle: RectangleElement = {
  id: 'rectangle',
  type: 'rectangle',
  ...box,
  ...colors,
};
export const ellipse: EllipseElement = { id: 'ellipse', type: 'ellipse', ...box, ...colors };
export const sticky: StickyElement = {
  id: 'sticky',
  type: 'sticky',
  ...box,
  fill: '#ffffff',
  text: 'Hello',
};
export const text: TextElement = { id: 'text', type: 'text', ...box, text: 'Hello', fontSize: 20 };
export const arrow: ArrowElement = {
  id: 'arrow',
  type: 'arrow',
  z: 0,
  start: { x: 0, y: 0 },
  end: { x: 100, y: 100 },
  startBinding: null,
  endBinding: null,
  stroke: '#000000',
};
export const frame: Extract<CanvasElement, { type: 'frame' }> = {
  id: 'frame',
  type: 'frame',
  ...box,
  width: 400,
  height: 300,
  name: 'Login',
};
/** With right angles, between two elements that a test puts on the board. */
export const elbow: ArrowElement = {
  ...arrow,
  id: 'elbow',
  route: 'elbow',
  startBinding: 'from',
  endBinding: 'to',
};
