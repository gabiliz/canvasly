import type { CanvasElement } from '@canvasly/shared';
import { describe, expect, onTestFinished, test } from 'vitest';
import * as Y from 'yjs';
import { stubCanvas } from '../test-canvas.ts';
import { ellipse, rectangle, sticky } from '../test-elements.ts';
import { BoardDocument } from './document.ts';
import { CanvasEngine } from './engine.ts';
import { withLook } from './look-colors.ts';
import { LOOKS } from './looks.ts';
import { DEFAULT_STYLES } from './styles.ts';

/** Two people who change the look of the same board. */

const { blueprint, chalk, mat, studio } = LOOKS;
const { fill, stroke } = DEFAULT_STYLES.rectangle;
const box = { ...rectangle, fill, stroke };
const oval = {
  ...ellipse,
  fill: DEFAULT_STYLES.ellipse.fill,
  stroke: DEFAULT_STYLES.ellipse.stroke,
  z: 1,
};
const note = { ...sticky, fill: DEFAULT_STYLES.sticky.fill, width: 200, height: 200, z: 2 };

/** The font of some looks cannot load here, but a promise is still in between. */
const fontLoaded = () => new Promise((resolve) => setTimeout(resolve));

function people(ids: readonly number[], elements: CanvasElement[], look: typeof studio) {
  const name = look.settings.look;
  const start = new Y.Doc();
  const colored = name ? elements.map((element) => withLook(element, name)) : elements;
  new BoardDocument(colored, start, look.settings);
  const [ana, bruno] = ids.map((clientId) => {
    stubCanvas({ width: 800, height: 600 });
    const doc = new Y.Doc();
    doc.clientID = clientId;
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(start));
    const root = document.createElement('div');
    const board = new BoardDocument([], doc);
    const [scene, overlay] = [document.createElement('canvas'), document.createElement('canvas')];
    const engine = new CanvasEngine(board, { root, scene, overlay }, {});
    onTestFinished(() => engine.destroy());
    const choose = async (next: typeof studio) => {
      engine.changeSettings(next.settings);
      await fontLoaded();
    };
    const get = (id: string) => board.elements.get(id);
    return { doc, board, engine, choose, get };
  }) as [Person, Person];
  const sync = () => {
    Y.applyUpdate(bruno.doc, Y.encodeStateAsUpdate(ana.doc), 'net');
    Y.applyUpdate(ana.doc, Y.encodeStateAsUpdate(bruno.doc), 'net');
    expect(ana.board.elements).toEqual(bruno.board.elements);
    expect(ana.board.settings).toEqual(bruno.board.settings);
  };
  return { ana, bruno, sync };
}

interface Person {
  doc: Y.Doc;
  board: BoardDocument;
  engine: CanvasEngine;
  choose: (look: typeof studio) => Promise<void>;
  get: (id: string) => CanvasElement | undefined;
}

/** Every element has the colors of the look that the board has. */
function expectOneLook({ board }: Person) {
  const { look } = board.settings;
  if (!look) throw new Error('No look');
  for (const element of board.elements.values()) {
    const { ink, fills } = LOOKS[look];
    if (element.type === 'rectangle' || element.type === 'ellipse')
      expect(element).toMatchObject({ fill: fills[element.type], stroke: ink });
    else expect(element).toMatchObject({ fill: fills.sticky });
  }
}

describe.each([{ ids: [10, 20] }, { ids: [20, 10] }])(
  'two people, with the numbers $ids',
  ({ ids }) => {
    test('undoing my look leaves the one that someone chose after it', async () => {
      const looks = Object.values(LOOKS);
      for (const first of looks)
        for (const second of looks) {
          const { ana, bruno, sync } = people(ids, [box, oval, note], studio);
          await ana.choose(first);
          sync();
          await bruno.choose(second);
          sync();
          const before = new Map(ana.board.elements);
          ana.engine.undo();
          sync();
          expect(ana.board.settings.look).toBe(second.settings.look);
          expect(ana.board.elements).toEqual(before);
          expectOneLook(ana);
        }
    });

    test('two looks at the same time end as one of them', async () => {
      for (const start of [blueprint, studio, chalk]) {
        const { ana, bruno, sync } = people(ids, [box, oval, note], start);
        await Promise.all([ana.choose(chalk), bruno.choose(studio)]);
        sync();
        expectOneLook(ana);
        for (const { engine } of [ana, bruno]) {
          engine.undo();
          sync();
          expectOneLook(ana);
        }
      }
    });

    test('the size of a note stays when the look after it has the same font', async () => {
      const { ana, bruno, sync } = people(ids, [note], chalk);
      await ana.choose(studio);
      // As if the letters of the new font were larger.
      ana.engine.undo();
      const tall = { ...(ana.get('sticky') as typeof sticky), height: 332 };
      ana.board.changeSettings(studio.settings, [withLook(tall, 'studio')]);
      sync();
      await bruno.choose(mat);
      sync();
      ana.engine.undo();
      sync();
      expect(bruno.get('sticky')).toMatchObject({ height: 332, fill: mat.fills.sticky });
    });

    test('the size of a shape with text stays when the look after it has the same font', async () => {
      const { ana, bruno, sync } = people(ids, [{ ...box, text: 'Login' }], chalk);
      await ana.choose(studio);
      // As if the letters of the new font were larger.
      ana.engine.undo();
      const tall = { ...(ana.get('rectangle') as typeof rectangle), height: 332 };
      ana.board.changeSettings(studio.settings, [withLook(tall, 'studio')]);
      sync();
      await bruno.choose(mat);
      sync();
      ana.engine.undo();
      sync();
      expect(bruno.get('rectangle')).toMatchObject({
        height: 332,
        fontSize: 20,
        text: 'Login',
        fill: mat.fills.rectangle,
      });
    });

    test('a color that someone chose stays, also when it was already that one', async () => {
      const { ana, bruno, sync } = people(ids, [box], studio);
      await ana.choose(mat);
      sync();
      bruno.engine.selectAll();
      bruno.engine.setStyle({ fill: mat.fills.rectangle });
      sync();
      ana.engine.undo();
      sync();
      expect(ana.get('rectangle')).toMatchObject({
        fill: mat.fills.rectangle,
        lookFill: null,
        stroke: studio.ink,
      });
    });
  },
);
