import { CanvasView } from './canvas/canvas-view.tsx';
import { createDemoScene } from './canvas/demo-scene.ts';
import { Scene } from './canvas/scene.ts';

// Stands in for a real board until elements can be created and saved.
const scene = new Scene(createDemoScene(5_000));

export function App() {
  return (
    <main>
      <h1 className="visually-hidden">Canvasly</h1>
      <CanvasView scene={scene} />
    </main>
  );
}
