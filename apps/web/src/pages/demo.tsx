import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { CanvasView } from '../canvas/canvas-view.tsx';
import { createDemoScene } from '../canvas/demo-scene.ts';
import { BoardDocument } from '../canvas/document.ts';
import { LOOKS } from '../canvas/looks.ts';
import { BoardBar } from './board-bar.tsx';
import styles from './pages.module.css';

const MAX_DEMO_ELEMENTS = 20_000;

/** `/demo?elements=5000` starts with that many elements, to try the board under load. */
export function DemoPage() {
  const [params] = useSearchParams();
  const [document] = useState(
    () => new BoardDocument(demoElements(params), undefined, LOOKS.studio.settings),
  );
  return (
    <>
      <BoardBar title="Demo" back="Back to the start page">
        <p className={styles.barNote}>Nothing here is saved.</p>
      </BoardBar>
      <main>
        <CanvasView document={document} />
      </main>
    </>
  );
}

function demoElements(params: URLSearchParams) {
  const count = Number(params.get('elements'));
  return Number.isInteger(count) && count > 0
    ? createDemoScene(Math.min(count, MAX_DEMO_ELEMENTS))
    : [];
}
