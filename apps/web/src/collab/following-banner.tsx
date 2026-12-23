import { Button } from '@gabiliz/forge-react/button';
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { isTextField } from '../canvas/canvas-view.tsx';
import styles from './collaboration.module.css';
import type { Following } from './following.ts';

/** Who is being followed: a frame in their color, their name and a way out. */
export function FollowingBanner({ following }: { following: Following }) {
  const person = useStore(following.person);
  const active = person !== null;

  useEffect(() => {
    if (!active) return;
    const stop = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isTextField(event.target)) return;
      // An open dialog closes first.
      if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return;
      // One step at a time: the selection stays until the next Escape.
      event.stopPropagation();
      following.stop();
    };
    window.addEventListener('keydown', stop, { capture: true });
    return () => window.removeEventListener('keydown', stop, { capture: true });
  }, [active, following]);

  return (
    <>
      {person && (
        <div className={styles.frame} style={{ borderColor: person.color }} aria-hidden="true" />
      )}
      <div className={styles.banner} hidden={!active}>
        <p>{person && `Following ${person.name}`}</p>
        <Button variant="outline" size="sm" onClick={() => following.stop()}>
          Stop (Esc)
        </Button>
      </div>
      <p role="status" className="visually-hidden">
        {person && `Following ${person.name}. Press Escape to stop.`}
      </p>
    </>
  );
}
