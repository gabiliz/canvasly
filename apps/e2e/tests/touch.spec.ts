import type { CDPSession } from '@playwright/test';
import { expect, expectSameBoard, type Person, type Point, test } from '../people.ts';

/** Real touches, with any number of fingers. Playwright itself only taps. */
class Fingers {
  readonly #session: CDPSession;
  #down: Point[] = [];

  private constructor(session: CDPSession) {
    this.#session = session;
  }

  static async of({ page }: Person): Promise<Fingers> {
    return new Fingers(await page.context().newCDPSession(page));
  }

  /** One more finger. */
  async put(point: Point): Promise<void> {
    this.#down = [...this.#down, point];
    await this.#send('touchStart');
  }

  async slide(points: readonly Point[], steps = 10): Promise<void> {
    const from = this.#down;
    for (let step = 1; step <= steps; step++) {
      this.#down = from.map(({ x, y }, index) => {
        const to = points[index] ?? { x, y };
        return { x: x + ((to.x - x) * step) / steps, y: y + ((to.y - y) * step) / steps };
      });
      await this.#send('touchMove');
    }
  }

  /** All of them, or only the last ones. */
  async lift(count = this.#down.length): Promise<void> {
    const left = this.#down.length - count;
    // Unlike the other types, this one takes the fingers that go away.
    await this.#send('touchEnd', left);
    this.#down = this.#down.slice(0, left);
  }

  /** What the system does when it takes the fingers for something else. */
  async cancel(): Promise<void> {
    this.#down = [];
    await this.#send('touchCancel');
  }

  async #send(
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    first = 0,
  ): Promise<void> {
    const touchPoints = this.#down.map(({ x, y }, id) => ({ x, y, id })).slice(first);
    await this.#session.send('Input.dispatchTouchEvent', { type, touchPoints });
  }
}

const zoomOf = (person: Person) =>
  person.page.getByRole('group', { name: 'Zoom' }).getByText(/^\d+%$/);

test('someone zooms with two fingers and then draws with one, and the others see only the drawing', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'viewer']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await ana.draw({ x: 500, y: 300 });
  await expectSameBoard(ana, bruno, 1);
  const before = await ana.elements();
  await bruno.page.getByRole('button', { name: '2 people here' }).click();
  await bruno.page.getByRole('button', { name: 'Follow Ana' }).click();
  await expect(bruno.page.getByText('Following Ana', { exact: true })).toBeVisible();

  // The first finger already draws when the second one arrives.
  const fingers = await Fingers.of(ana);
  await ana.page.keyboard.press('p');
  await fingers.put({ x: 450, y: 300 });
  await fingers.slide([{ x: 480, y: 340 }]);
  await fingers.put({ x: 580, y: 340 });
  await fingers.slide([
    { x: 400, y: 400 },
    { x: 600, y: 400 },
  ]);
  await expect(zoomOf(ana)).toHaveText('200%');
  // The one that is left would draw a line across the board.
  await fingers.lift(1);
  await fingers.slide([{ x: 800, y: 600 }]);
  await fingers.lift();
  await expect(zoomOf(ana)).toHaveText('200%');
  await expect(zoomOf(bruno)).toHaveText('200%');
  await expectSameBoard(ana, bruno, 1);
  expect(await ana.elements()).toEqual(before);

  await ana.page.keyboard.press('p');
  await fingers.put({ x: 700, y: 300 });
  await fingers.slide([{ x: 800, y: 380 }]);
  await fingers.lift();
  await expectSameBoard(ana, bruno, 2);
  await ana.page.keyboard.press('Control+z');
  await expectSameBoard(ana, bruno, 1);
  expect(await ana.elements()).toEqual(before);

  // A viewer has nothing to draw, and looks around on their own.
  const theirs = await Fingers.of(bruno);
  await theirs.put({ x: 400, y: 300 });
  await theirs.put({ x: 600, y: 300 });
  await theirs.slide([
    { x: 450, y: 350 },
    { x: 550, y: 350 },
  ]);
  await theirs.lift();
  await expect(zoomOf(bruno)).toHaveText('100%');
  await expect(bruno.page.getByText('Following Ana', { exact: true })).toHaveCount(0);
  await expect(zoomOf(ana)).toHaveText('200%');
});

test('after fingers that were lost or on a button, one finger still draws', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.open(await ana.createBoard());
  const fingers = await Fingers.of(ana);
  let count = 0;
  const draw = async () => {
    await ana.page.keyboard.press('p');
    await fingers.put({ x: 300, y: 300 });
    await fingers.slide([{ x: 400, y: 350 }]);
    await fingers.lift();
    await ana.expectElements(++count);
    await expect(zoomOf(ana)).toHaveText('100%');
  };
  await draw();

  await fingers.put({ x: 300, y: 300 });
  await fingers.cancel();
  await draw();

  await fingers.put({ x: 300, y: 300 });
  await fingers.put({ x: 500, y: 300 });
  await fingers.cancel();
  await draw();

  await fingers.put({ x: 300, y: 300 });
  await fingers.put({ x: 500, y: 300 });
  await ana.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await fingers.lift();
  await draw();

  const button = await ana.page.getByRole('button', { name: 'Zoom in' }).boundingBox();
  if (!button) throw new Error('No button');
  const onButton = { x: button.x + button.width / 2, y: button.y + button.height / 2 };
  await fingers.put(onButton);
  await fingers.put({ x: 300, y: 300 });
  await fingers.slide([onButton, { x: 500, y: 400 }]);
  await fingers.lift();
  // The finger on the board drew, as with one finger.
  await ana.expectElements(++count);
  await draw();
});
