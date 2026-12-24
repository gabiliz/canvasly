import type { CanvasEngine } from './engine.ts';

export type ExportFormat = 'png' | 'svg';

/** Downloads the selection, or the whole board when nothing is selected. */
export async function exportBoard(_engine: CanvasEngine, _format: ExportFormat): Promise<void> {}
