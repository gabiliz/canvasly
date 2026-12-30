import type { ArrowElement, LookName, RectangleElement } from '@canvasly/shared';
import { useLayoutEffect, useRef } from 'react';
import styles from './look-menu.module.css';
import { LOOKS } from './looks.ts';
import { type Context2D, drawScene } from './renderer.ts';
import { Scene } from './scene.ts';
import { lookOf } from './shapes.ts';

/** The part of a board that it shows, in world units. */
const SIZE = { width: 280, height: 140 };
/** It is shown at about half of that size, so this is enough for the sharpest screens. */
const PIXEL_RATIO = 1.5;

/** A small board with this look. The renderer of the board draws it, so it cannot differ from one. */
export function LookPreview({ look }: { look: LookName }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (context) drawPreview(context, look);
  }, [look]);
  return (
    <span aria-hidden="true">
      <canvas
        ref={canvas}
        className={styles.preview}
        // The color behind the canvas of a board is also in its styles.
        style={{ background: LOOKS[look].settings.background }}
        width={SIZE.width * PIXEL_RATIO}
        height={SIZE.height * PIXEL_RATIO}
      />
    </span>
  );
}

function drawPreview(context: Context2D, look: LookName): void {
  const { settings, ink } = LOOKS[look];
  drawScene(
    { context, size: SIZE, pixelRatio: PIXEL_RATIO },
    new Scene(elementsOf(look)),
    { x: 0, y: 0, zoom: 1 },
    {
      textColor: ink,
      gridColor: settings.gridColor,
      gridMajor: false,
      gridStyle: settings.gridStyle ?? 'lines',
      look: lookOf(settings),
      // There is no text in it, which could not be read at this size.
      fontFamily: 'sans-serif',
      measure: () => 0,
    },
    settings,
  );
}

function elementsOf(look: LookName): [RectangleElement, RectangleElement, ArrowElement] {
  const { ink: stroke, strokeWidth, fills } = LOOKS[look];
  const line = { z: 0, stroke, strokeWidth };
  return [
    {
      ...line,
      id: 'rectangle',
      type: 'rectangle',
      x: 24,
      y: 38,
      width: 88,
      height: 64,
      rotation: 0,
      fill: fills.rectangle,
    },
    {
      ...line,
      id: 'diamond',
      type: 'rectangle',
      shape: 'diamond',
      x: 168,
      y: 20,
      width: 96,
      height: 100,
      rotation: 0,
      fill: fills.diamond,
    },
    {
      ...line,
      id: 'arrow',
      type: 'arrow',
      start: { x: 118, y: 70 },
      end: { x: 160, y: 70 },
      startBinding: null,
      endBinding: null,
    },
  ];
}
