import { useState } from 'react';
import { CanvasView } from './canvas/canvas-view.tsx';
import { createDemoScene } from './canvas/demo-scene.ts';
import { BoardDocument } from './canvas/document.ts';

const MAX_DEMO_ELEMENTS = 20_000;

export function App() {
  const [document] = useState(() => new BoardDocument(demoElements()));
  return (
    <main>
      <h1 className="visually-hidden">Canvasly</h1>
      <CanvasView document={document} />
    </main>
  );
}

/** `?demo=5000` starts with that many elements, to try the board under load. */
function demoElements() {
  const count = Number(new URLSearchParams(window.location.search).get('demo'));
  return Number.isInteger(count) && count > 0
    ? createDemoScene(Math.min(count, MAX_DEMO_ELEMENTS))
    : [];
}
