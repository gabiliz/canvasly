import { type RefObject, useLayoutEffect, useState } from 'react';

/**
 * How many tools stay in the toolbar. When not all of them fit, one place goes to the button that
 * holds the others.
 */
export function toolsThatFit(room: number, slot: number, gap: number, total: number): number {
  // Without a layout, as in tests, there is nothing to measure.
  if (room <= 0 || slot <= 0) return total;
  const places = Math.floor((room + gap) / (slot + gap));
  return places >= total ? total : Math.max(0, places - 1);
}

/**
 * `rail` is as wide as the toolbar may be. Everything in the toolbar except the tools is measured, so
 * it can change without this knowing.
 */
export function useToolsThatFit(
  rail: RefObject<HTMLElement | null>,
  toolbar: RefObject<HTMLElement | null>,
  total: number,
): number {
  const [count, setCount] = useState(total);
  useLayoutEffect(() => {
    const available = rail.current;
    const bar = toolbar.current;
    if (!available || !bar) return;
    const measure = () => {
      const group = bar.querySelector('fieldset');
      const button = group?.querySelector('button');
      if (!group || !button) return;
      const gap = Number.parseFloat(getComputedStyle(group).columnGap) || 0;
      const room = available.clientWidth - (bar.offsetWidth - group.offsetWidth);
      setCount(toolsThatFit(room, button.offsetWidth, gap, total));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(available);
    // The text of the other buttons changes its width with the font of the board.
    observer.observe(bar);
    return () => observer.disconnect();
  }, [rail, toolbar, total]);
  return Math.min(count, total);
}
