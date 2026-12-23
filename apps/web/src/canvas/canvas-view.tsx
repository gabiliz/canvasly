import { Button, type ButtonProps } from '@gabiliz/forge-react/button';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import styles from './canvas-view.module.css';
import { CanvasEngine } from './engine.ts';
import type { Scene } from './scene.ts';

const ZOOM_STEP = 1.25;

export function CanvasView({ scene }: { scene: Scene }) {
  const sceneLayer = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<CanvasEngine | null>(null);

  useEffect(() => {
    if (!sceneLayer.current || !overlay.current) return;
    const created = new CanvasEngine(scene, {
      scene: sceneLayer.current,
      overlay: overlay.current,
    });
    setEngine(created);
    return () => {
      created.destroy();
      setEngine(null);
    };
  }, [scene]);

  return (
    <div className={styles.root}>
      <canvas
        ref={sceneLayer}
        className={styles.layer}
        role="img"
        aria-label={`Whiteboard with ${scene.elements.length} elements`}
      />
      <canvas ref={overlay} className={`${styles.layer} ${styles.overlay}`} />
      {engine && <ZoomControls engine={engine} />}
    </div>
  );
}

function ZoomControls({ engine }: { engine: CanvasEngine }) {
  const { zoom } = useSyncExternalStore(engine.subscribe, engine.getCamera);
  return (
    <fieldset className={styles.controls} aria-label="Zoom">
      <ControlButton aria-label="Zoom out" onClick={() => engine.zoomBy(1 / ZOOM_STEP)}>
        −
      </ControlButton>
      <ControlButton
        className={styles.level}
        aria-label={`Zoom ${formatZoom(zoom)}, reset to 100%`}
        onClick={() => engine.resetZoom()}
      >
        {formatZoom(zoom)}
      </ControlButton>
      <ControlButton aria-label="Zoom in" onClick={() => engine.zoomBy(ZOOM_STEP)}>
        +
      </ControlButton>
      <ControlButton onClick={() => engine.zoomToFit()}>Fit</ControlButton>
    </fieldset>
  );
}

/** A click does not move the focus here, so holding space still pans afterwards. */
function ControlButton(props: ButtonProps) {
  return (
    <Button variant="ghost" size="sm" onMouseDown={(event) => event.preventDefault()} {...props} />
  );
}

function formatZoom(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}
