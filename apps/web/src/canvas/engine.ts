import type { ArrowElement, BoardSettings, CanvasElement } from '@canvasly/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  type ArrangeAction,
  type Arrangeable,
  arrange,
  arrangeableOf,
  canArrange,
  carriedArrows,
  freePlace,
  isUnlocked,
  releasedArrows,
} from './arrange.ts';
import { labelGap } from './arrow-label.ts';
import { canBind, resolveArrow } from './bindings.ts';
import {
  type Camera,
  centerOn,
  fitBounds,
  MAX_ZOOM,
  MIN_ZOOM,
  panBy,
  pinchBy,
  screenToWorld,
  visibleBounds,
  zoomAt,
} from './camera.ts';
import { cloneElements } from './clipboard.ts';
import { needsCode, prepareCode } from './code.ts';
import { type BoardColors, boardColors } from './colors.ts';
import type { BoardDocument, DocumentChange } from './document.ts';
import {
  boxCenter,
  type FrameElement,
  isBox,
  isFrame,
  isShape,
  keepsWithoutText,
  opacityOf,
  type ShapeElement,
  STROKE_WIDTH,
  shapeBounds,
  typedTextOf,
} from './elements.ts';
import { ERASER_CURSOR, ERASER_RADIUS, touchedBy } from './eraser.ts';
import { isLoaded, loadFont } from './fonts.ts';
import {
  contentOf,
  leaveOut,
  movesAlong,
  nextFrameName,
  type Placements,
  placeByMiddle,
  placeUnder,
  unitsOf,
  withFrames,
} from './frames.ts';
import {
  type Bounds,
  boundsOfPoints,
  clamp,
  containsBounds,
  type Point,
  type Size,
  unionBounds,
} from './geometry.ts';
import {
  detached,
  type GestureContext,
  type GestureResult,
  isSnapTarget,
  runGesture,
} from './gestures.ts';
import { type HandlePosition, handleAt, selectionHandles } from './handles.ts';
import { Laser } from './laser.ts';
import { asChosen, defaultColorKeys, stylesWithLook, withLook } from './look-colors.ts';
import {
  type ArrowTool,
  type Command,
  type EditableElement,
  type Event,
  type Gesture,
  IDLE,
  isArrowTool,
  isBrush,
  isDrawingTool,
  isEditing,
  isGesture,
  isMovingByKeys,
  isShapeTool,
  type Pointer,
  type ShapeTool,
  type State,
  type Target,
  type Tool,
  transition,
} from './machine.ts';
import { newArrow, newText } from './new-elements.ts';
import { type Canvases, MainPainter, type Painter, type PaintTime } from './painter.ts';
import { Fingers } from './pinch.ts';
import { rebase } from './rebase.ts';
import { Scene } from './scene.ts';
import { lookOf } from './shapes.ts';
import {
  DEFAULT_STYLES,
  type ElementStyle,
  styleFor,
  styleForElement,
  type ToolStyles,
  toolOf,
  toolStyle,
  widthsOf,
  withStyle,
} from './styles.ts';
import {
  type BoardFont,
  createBoardFont,
  isSizedByText,
  type MeasureText,
  withText,
} from './text.ts';
import { selectionFrame, translate } from './transform.ts';
import { canPaintInWorker, WorkerPainter } from './worker-painter.ts';

const HIT_TOLERANCE = 4;
const FIT_PADDING = 40;
/** Space around an element brought into view, in screen pixels. The controls are inside of it. */
const REVEAL_PADDING = 80;
const NEW_ARROW_LENGTH = 140;
const WHEEL_LINE_HEIGHT = 16;
/** Mouse wheels send about 100 per notch and trackpad pinches less than 10. This evens them out. */
const MAX_ZOOM_DELTA = 25;
const DUPLICATE_OFFSET = { x: 20, y: 20 };
/** How much of its opacity an element keeps while it waits for the eraser to be released. */
const ERASED_OPACITY = 0.25;

const NOTHING: ReadonlySet<string> = new Set();

/** What the interface around the canvas shows. */
export interface BoardState {
  readonly camera: Camera;
  /** Of the screen, in CSS pixels. */
  readonly size: Size;
  /** Viewers can look around, select and copy, and nothing else. */
  readonly readOnly: boolean;
  readonly tool: Tool;
  readonly selection: ReadonlySet<string>;
  /** What can be done with the selection, given its locks and groups. */
  readonly arrangeable: Arrangeable;
  /** How many times a key did nothing because all that is selected is locked. */
  readonly lockedTries: number;
  readonly editing: EditableElement | null;
  /** The open text editor has text that is not in the document yet. */
  readonly hasTyped: boolean;
  readonly grid: boolean;
  /** Of the board, for everyone. */
  readonly settings: BoardSettings;
  /** Of the board, as this browser has it now. It is another one when it has loaded. */
  readonly font: BoardFont;
  /** What new elements look like. */
  readonly styles: ToolStyles;
  readonly elementCount: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

/** What a change to the document came from. `move` is the arrow keys. */
export type ChangeCause =
  'edit' | 'move' | 'erase' | 'undo' | 'redo' | 'someoneElse' | ArrangeAction;

export type ChangeListener = (change: DocumentChange, cause: ChangeCause) => void;

/** Where someone is looking: the world point in the middle of their screen. */
export interface View extends Point {
  readonly zoom: number;
}

/** New canvases for each engine, because a canvas that went to a worker cannot come back. */
interface Layers extends Canvases {
  /** Contains the canvases and the controls. Takes the wheel, so the page never zooms. */
  readonly root: HTMLElement;
}

export type Rendering = 'worker' | 'main';

interface EngineOptions {
  readonly readOnly?: boolean;
  /** Where to draw. By default, in a worker when the browser can. */
  readonly rendering?: Rendering | undefined;
  /** Drawing in a worker failed. It needs a new engine, which draws on the main thread. */
  readonly onRenderingError?: () => void;
  /** For the benchmark. */
  readonly onPaint?: (time: PaintTime) => void;
}

/** What Safari calls a GestureEvent. It is not a standard, so TypeScript does not have it. */
interface TrackpadPinchEvent extends UIEvent {
  /** How much the fingers moved apart since the start, where it is 1. */
  readonly scale: number;
  /** The cursor. The documentation does not have it, so it may be missing. */
  readonly clientX?: number;
  readonly clientY?: number;
}

/** A gesture in progress. Nothing is in the document until it finishes. */
interface Session {
  context: GestureContext;
  selectionBefore: ReadonlySet<string>;
  /** Elements of the gesture that someone else changed since it started. */
  readonly theirs: Map<string, CanvasElement>;
  result: GestureResult | null;
  /** What the eraser will take away when it is released. */
  readonly erased: Set<string>;
  /** How many points of the eraser's path have been looked at. */
  swept: number;
  /** Of the frames that move. `null` after someone else changed something, and then it is read again. */
  content: readonly FrameContent[] | null;
}

/** As the document has it, which someone else can change while the frame moves. */
interface FrameContent {
  readonly frame: FrameElement;
  /** Also what stays, such as a locked element. */
  readonly ids: ReadonlySet<string>;
  readonly moving: readonly CanvasElement[];
}

/**
 * Connects the parts: input goes to the state machine, its commands change the document or the
 * store, and both are drawn at most once per frame.
 */
export class CanvasEngine {
  readonly store: StoreApi<BoardState>;
  /** Never in the document: there is nothing to save, to undo or to lose. */
  readonly laser = new Laser();
  readonly #sansFont: string;
  readonly #document: BoardDocument;
  readonly #scene: Scene;
  readonly #painter: Painter;
  readonly #layers: Layers;
  readonly #abort = new AbortController();
  readonly #resizeObserver: ResizeObserver;
  readonly #unsubscribe: () => void;
  readonly #pointerListeners = new Set<() => void>();
  readonly #changeListeners = new Set<ChangeListener>();
  /** The document reports a change while it is made, so the rest is from someone else. */
  #cause: ChangeCause = 'someoneElse';
  /** The element that the keyboard is on in the list for screen readers. */
  #focused: string | null = null;
  #frame = 0;
  #sceneDirty = true;
  /** Whether this person wants the grid, or `null` to do what the board says. */
  #gridChoice: boolean | null = null;
  #state: State = IDLE;
  #session: Session | null = null;
  /** Elements that the scene shows differently from the document. */
  #previewed: ReadonlySet<string> = new Set();
  #pointer: Pointer | null = null;
  /** The point of the selected arrow that was clicked, which Delete removes. */
  #point: number | null = null;
  /** The text when the editor opened, to know if this user changed it. */
  #originalText = '';
  #activePointer: number | null = null;
  /** Only the ones that touched the board, and not a button or a menu. */
  readonly #fingers = new Fingers();
  #pinchFrame = 0;
  /** What was selected before the finger that is down, because pressing already selects. */
  #selectionBeforeFinger: ReadonlySet<string> = NOTHING;
  /** Of the pinch on a trackpad in Safari, at its last event. */
  #trackpadScale: number | null = null;
  #spaceHeld = false;
  /** The last call that changed each setting, because one that waits for a font can end late. */
  readonly #settingCalls = new Map<string, symbol>();

  constructor(
    document: BoardDocument,
    layers: Layers,
    {
      readOnly = false,
      rendering = canPaintInWorker() ? 'worker' : 'main',
      onRenderingError = () => {},
      onPaint,
    }: EngineOptions = {},
  ) {
    this.#document = document;
    this.#layers = layers;
    this.#sansFont = getComputedStyle(layers.overlay).fontFamily;
    const font = createBoardFont(document.settings.font, this.#sansFont);
    this.#scene = new Scene(document.elements.values(), font.measure);
    this.#painter =
      rendering === 'worker'
        ? new WorkerPainter(layers, { onPaint, onError: onRenderingError })
        : new MainPainter(layers, this.#scene, () => this.#font, onPaint);
    this.#painter.apply(document.elements.values(), []);
    this.#prepareCode(document.elements.values());
    this.store = createStore<BoardState>(() => ({
      camera: { x: 0, y: 0, zoom: 1 },
      size: { width: 0, height: 0 },
      readOnly,
      tool: 'select',
      selection: NOTHING,
      arrangeable: arrangeableOf([], document.elements),
      lockedTries: 0,
      editing: null,
      hasTyped: false,
      grid: document.settings.grid,
      settings: document.settings,
      font,
      styles: stylesWithLook(DEFAULT_STYLES, undefined, document.settings.look),
      elementCount: document.elements.size,
      canUndo: document.canUndo,
      canRedo: document.canRedo,
    }));
    this.#unsubscribe = document.subscribe((change) => this.#onDocumentChange(change));
    this.#resizeObserver = new ResizeObserver(() => this.#resize());
    this.#resizeObserver.observe(layers.overlay);
    this.#resize();
    this.#listen();
    this.#applyFont();
  }

  destroy(): void {
    this.#abort.abort();
    this.#resizeObserver.disconnect();
    this.#unsubscribe();
    cancelAnimationFrame(this.#frame);
    this.#painter.destroy();
    this.laser.clear();
  }

  // View

  /** Multiplies the zoom, around the center of the screen. */
  zoomBy(factor: number): void {
    this.#setCamera(zoomAt(this.#camera, this.#center(), this.#camera.zoom * factor));
  }

  resetZoom(): void {
    this.#setCamera(zoomAt(this.#camera, this.#center(), 1));
  }

  zoomToFit(): void {
    const { bounds } = this.#scene;
    if (bounds) this.#setCamera(fitBounds(bounds, this.#size, FIT_PADDING));
  }

  get #font(): BoardFont {
    return this.store.getState().font;
  }

  get fontFamily(): string {
    return this.#font.fontFamily;
  }

  get view(): View {
    return { ...screenToWorld(this.#camera, this.#center()), zoom: this.#camera.zoom };
  }

  showView({ x, y, zoom }: View): void {
    const point = { minX: x, minY: y, maxX: x, maxY: y };
    this.#setCamera(centerOn(point, this.#size, clamp(zoom, MIN_ZOOM, MAX_ZOOM)));
  }

  /** The pointer in world coordinates, or `null` when it is not on the board. */
  get pointer(): Point | null {
    return this.#pointer?.world ?? null;
  }

  /** Not in the store, because it changes all the time and no component shows it. */
  onPointerMove(listener: () => void): () => void {
    this.#pointerListeners.add(listener);
    return () => this.#pointerListeners.delete(listener);
  }

  /** Only for this person. `changeSettings` changes the grid of the board. */
  toggleGrid(): void {
    this.#gridChoice = !this.store.getState().grid;
    this.store.setState({ grid: this.#gridChoice });
    this.#invalidateScene();
  }

  /** What the board is drawn with, for the theme and the background there are now. */
  get colors(): BoardColors {
    const styles = getComputedStyle(this.#layers.overlay);
    const read = (name: string) => styles.getPropertyValue(`--canvas-${name}`);
    const theme = {
      text: read('text'),
      grid: read('grid'),
      accent: read('accent'),
      guide: read('guide'),
      handle: read('handle'),
    };
    return boardColors(theme, this.store.getState().settings);
  }

  /** Outlines the element that the keyboard is on in the list of elements. */
  focusElement(id: string | null): void {
    this.#focused = id;
    this.#requestFrame();
  }

  /**
   * Also brings it into view. Without animation, so there is nothing to reduce for people who ask
   * for less motion.
   */
  goToElement(id: string): void {
    this.#reveal(id);
    this.focusElement(id);
  }

  /** As the document has them, without the preview of a gesture. */
  get savedElements(): ReadonlyMap<string, CanvasElement> {
    return this.#document.elements;
  }

  /** As it is on screen: with the ends of an attached arrow where its elements are now. */
  elementOnScreen(id: string): CanvasElement | undefined {
    return this.#scene.get(id);
  }

  readonly #onScreen = (id: string) => this.#scene.get(id);

  get elementsInView(): CanvasElement[] {
    return this.#scene.query(visibleBounds(this.#camera, this.#size));
  }

  /** Not in the store, because every edit of someone else would copy all the elements. */
  onElementsChange(listener: ChangeListener): () => void {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  // Editing

  setTool(tool: Tool): void {
    if (this.store.getState().readOnly && tool !== 'select') return;
    this.#settle();
    this.store.setState({ tool });
    // So that the first block already has the right size.
    if (tool === 'code') void prepareCode();
    this.#requestFrame();
  }

  /** Backs out one step: the gesture, then the tool, then the selection. */
  cancel(): void {
    if (this.#state.type !== 'idle') this.#send({ type: 'cancel' });
    else if (this.store.getState().tool !== 'select') this.setTool('select');
    else if (this.#point !== null) this.#selectPoint(null);
    else this.#select([]);
  }

  selectAll(): void {
    this.setTool('select');
    this.#select(
      [...this.#document.elements.values()].filter(isUnlocked).map((element) => element.id),
    );
  }

  /** Everything on the board as it looks now, with what is being typed or dragged, in paint order. */
  get elements(): CanvasElement[] {
    const { bounds } = this.#scene;
    return bounds ? this.#scene.query(bounds) : [];
  }

  /** With the rest of their groups. */
  select(ids: Iterable<string>): void {
    this.#settle();
    this.#select(this.#withGroups(ids, true));
  }

  /** Adds an element to the selection or takes it out, together with its group. */
  toggleSelected(id: string): void {
    const { selection } = this.store.getState();
    if (!selection.has(id)) this.select([...selection, id]);
    else {
      this.#settle();
      this.#deselect(id);
    }
  }

  /** The elements in the group of this one, itself included. Only itself when it is not in one. */
  groupOf(id: string): Iterable<string> {
    return this.#scene.groupOf(id);
  }

  /** Changes the order, group, lock or place of what is selected, as one step to undo. */
  arrange(action: ArrangeAction): void {
    this.#settle();
    const { arrangeable, readOnly, selection } = this.store.getState();
    if (readOnly || !canArrange(action, arrangeable)) return;
    const { elements } = this.#document;
    const changed = arrange(action, elementsOf(selection, elements), elements);
    if (changed.length > 0) this.#write((document) => document.change(changed), action);
    // It was already like that, which people who cannot see it want to know.
    else for (const listener of this.#changeListeners) listener({ changed, removed: [] }, action);
  }

  /** A key would have changed the selection. It says nothing when that is not because of a lock. */
  tellLocked(): void {
    const { arrangeable, lockedTries, readOnly, tool } = this.store.getState();
    if (readOnly || tool !== 'select' || arrangeable.locked === 0 || arrangeable.unlocked > 0)
      return;
    this.store.setState({ lockedTries: lockedTries + 1 });
  }

  /**
   * Moves the selection with the arrow keys. Like a drag, it is a preview until `finishNudge`, so
   * holding a key down is one step to undo. Returns whether there was something to move.
   */
  nudge(delta: Point): boolean {
    if (this.store.getState().arrangeable.unlocked === 0) {
      this.tellLocked();
      return false;
    }
    this.#send({ type: 'nudge', delta });
    return isMovingByKeys(this.#state);
  }

  finishNudge(): void {
    if (isMovingByKeys(this.#state)) this.#send({ type: 'submit' });
  }

  /**
   * What a click with the current tool does, in the middle of the screen, for people who do not use
   * a pointer. An arrow connects the two selected elements, if there are two.
   */
  addInMiddle(): void {
    const { tool } = this.store.getState();
    if (!isDrawingTool(tool) || isBrush(tool)) return;
    if (this.#activePointer !== null) return;
    this.#settle();
    if (isArrowTool(tool)) {
      this.#addArrow(tool);
      return;
    }
    const screen = this.#center();
    // A frame goes around what is there, and what is added goes in the middle of a frame.
    const others = this.elementsInView.filter((each) => isFrame(each) === (tool === 'frame'));
    const world = freePlace(screenToWorld(this.#camera, screen), others);
    const pointer = { screen, world, shift: false, mod: false };
    this.#send({ type: 'down', pointer, tool, target: { type: 'canvas' }, pan: false });
    this.#send({ type: 'up', pointer });
  }

  get selectedElements(): CanvasElement[] {
    const elements: CanvasElement[] = [];
    for (const id of this.store.getState().selection) {
      const element = this.#scene.get(id);
      if (element) elements.push(element);
    }
    return elements;
  }

  /** What a copy or an image of the selection has: a frame comes with all of its content. */
  get selectionWithContent(): CanvasElement[] {
    const { selectedElements } = this;
    const all = new Map(selectedElements.map((element) => [element.id, element]));
    for (const frame of selectedElements)
      if (isFrame(frame))
        for (const element of contentOf(frame, this.#scene)) all.set(element.id, element);
    return [...all.values()];
  }

  /** The selected elements that can change. */
  get #unlocked(): CanvasElement[] {
    const { selectedElements } = this;
    return this.store.getState().arrangeable.locked === 0
      ? selectedElements
      : selectedElements.filter(isUnlocked);
  }

  /**
   * Changes the selected elements, or without a selection what the current tool draws. Either way,
   * the next elements of the same kind look like this too.
   */
  setStyle(style: Partial<ElementStyle>): void {
    this.#restyle(() => style);
  }

  #restyle(change: (tool: ShapeTool) => Partial<ElementStyle>): void {
    this.#settle();
    const { selection, styles, tool } = this.store.getState();
    if (tool !== 'select' && !isShapeTool(tool)) return;
    const elements = elementsOf(selection, this.#document.elements).filter(isUnlocked);
    const next: Record<string, Partial<ElementStyle>> = { ...styles };
    if (tool !== 'select')
      next[tool] = { ...next[tool], ...asChosen(tool, styleFor(tool, change(tool))) };
    const changed =
      tool === 'select'
        ? elements.flatMap((element) => {
            if (isFrame(element)) return [];
            const kind = toolOf(element);
            const style = asChosen(kind, styleForElement(element, change(kind)));
            next[kind] = { ...next[kind], ...style };
            return withStyle(element, style, this.#font.measure);
          })
        : [];
    this.store.setState({ styles: next as ToolStyles });
    if (changed.length > 0) this.#write((document) => document.change(changed));
  }

  /** Thin, medium or thick, which is a different number for a pen and for a border. */
  setThickness(level: number): void {
    const { look } = this.store.getState().settings;
    this.#restyle((tool) => ({ strokeWidth: widthsOf(tool, look)[level] ?? STROKE_WIDTH }));
  }

  /** Heads turn a line that is not drawn yet into an arrow, or back. The rest of its style stays. */
  setToolHeads(heads: Partial<Pick<ElementStyle, 'startHead' | 'endHead'>>): void {
    const { styles, tool } = this.store.getState();
    if (!isArrowTool(tool)) return;
    // Not with `setStyle`, which would count the color as chosen.
    const next = { ...toolStyle(tool, styles), ...heads };
    const turned = next.startHead === 'none' && next.endHead === 'none' ? 'line' : 'arrow';
    this.setTool(turned);
    this.store.setState({ styles: { ...styles, [turned]: next } });
  }

  /** A look also gives its colors to the elements whose colors nobody chose, also locked ones. */
  changeSettings(settings: Partial<BoardSettings>): void {
    this.#settle();
    // What was just chosen has to show, also if the grid was hidden before.
    if (settings.grid !== undefined) this.#gridChoice = null;
    const call = Symbol();
    for (const key of Object.keys(settings)) this.#settingCalls.set(key, call);
    const { font } = settings;
    if (font === undefined || font === this.store.getState().settings.font || isLoaded(font)) {
      this.#writeSettings(settings);
      return;
    }
    void loadFont(font).then(() => {
      if (this.#abort.signal.aborted) return;
      // Without what was chosen again while the font was loading.
      const left = Object.entries(settings).filter(([key]) => this.#settingCalls.get(key) === call);
      if (left.length > 0) this.#writeSettings(Object.fromEntries(left));
    });
  }

  #writeSettings(settings: Partial<BoardSettings>): void {
    const { font, look } = settings;
    // The size of a text is the size that it has in its font, so all of them change with it.
    const measure =
      font !== undefined && font !== this.store.getState().settings.font
        ? createBoardFont(font, this.#sansFont).measure
        : null;
    const changed: CanvasElement[] = [];
    if (look || font)
      for (const element of this.#document.elements.values()) {
        const colored = look ? withLook(element, look) : element;
        changed.push(measure ? measuredAgain(colored, measure) : colored);
      }
    // Also what stays the same, or it would go away when someone undoes the look before this one.
    const rewrite = (element: CanvasElement) => [
      ...(look ? defaultColorKeys(element) : []),
      ...(font && isSizedByText(element) ? ['width', 'height'] : []),
    ];
    this.#write((document) => document.changeSettings(settings, changed, rewrite));
  }

  /** Measures with the font of the board, and again when it has loaded. */
  #applyFont(): void {
    const { font } = this.store.getState().settings;
    this.#setFont(createBoardFont(font, this.#sansFont));
    if (isLoaded(font)) return;
    void loadFont(font).then(() => {
      if (this.#abort.signal.aborted || this.store.getState().settings.font !== font) return;
      this.#setFont(createBoardFont(font, this.#sansFont));
    });
  }

  #setFont(font: BoardFont): void {
    this.store.setState({ font });
    this.#scene.setMeasure(font.measure);
    // What is typed in a shape can need more room in this font.
    if (this.#state.type === 'editing' && keepsWithoutText(this.#state.element) && this.#hasTyped)
      this.updateText(typedTextOf(this.#state.element));
    this.#invalidateScene();
  }

  /** Or only the point that was clicked, when there is one. */
  deleteSelection(): void {
    this.#settle();
    if (this.#point !== null) {
      this.#removePoint(this.#point);
      return;
    }
    // Not from the scene, which no longer has a text that was left empty.
    const { elements } = this.#document;
    const removable = elementsOf(this.store.getState().selection, elements).filter(isUnlocked);
    this.#remove(new Set(removable.map(({ id }) => id)), 'edit');
  }

  /**
   * For something that is in the clipboard now, so the content of a frame goes too: pasting brings it
   * back. Deleting a frame leaves its content on the board.
   */
  cutSelection(): void {
    if (this.#point !== null) {
      this.deleteSelection();
      return;
    }
    this.#settle();
    const { elements } = this.#document;
    const removable = elementsOf(this.store.getState().selection, elements).filter(isUnlocked);
    const content = removable.filter(isFrame).flatMap((frame) => contentOf(frame, this.#scene));
    const all = [...removable, ...content.filter(isUnlocked)];
    this.#remove(new Set(all.map(({ id }) => id)), 'edit');
  }

  /** As one step to undo. */
  #remove(removed: ReadonlySet<string>, cause: ChangeCause): void {
    if (removed.size === 0) return;
    // Arrows that lose their element stay where they are now, also when they are locked.
    const released = releasedArrows(removed, this.#document.elements, this.#onScreen);
    this.#write((document) => document.change(released, removed), cause);
  }

  #selectPoint(point: number | null): void {
    this.#point = point;
    this.#requestFrame();
  }

  #removePoint(index: number): void {
    this.#selectPoint(null);
    // The handles are for the elements that are not locked, and there can be others.
    const [selected] = this.#unlocked;
    const arrow = selected && this.#document.elements.get(selected.id);
    if (arrow?.type !== 'arrow') return;
    const points = (arrow.points ?? []).filter((_, each) => each !== index);
    this.#write((document) => document.change([{ ...arrow, points }]));
  }

  duplicateSelection(): void {
    this.#settle();
    this.#insert(this.selectionWithContent, DUPLICATE_OFFSET);
  }

  /** Adds copies centered on the pointer, or on the screen when the pointer is elsewhere. */
  paste(elements: readonly CanvasElement[]): void {
    this.#settle();
    const bounds = unionBounds(elements.map(shapeBounds));
    if (!bounds) return;
    const target = this.#pointer?.world ?? screenToWorld(this.#camera, this.#center());
    this.setTool('select');
    this.#insert(elements, {
      x: target.x - (bounds.minX + bounds.maxX) / 2,
      y: target.y - (bounds.minY + bounds.maxY) / 2,
    });
  }

  /**
   * Adds copies of what a saved board has, as one step to undo. A board without elements also takes
   * its settings and its locks, so it looks as it did when it was saved. A board that has something
   * keeps its look, and the copies arrive selected in the middle of the screen.
   */
  importBoard(elements: readonly CanvasElement[], settings: BoardSettings): void {
    if (this.store.getState().readOnly || elements.length === 0) return;
    this.#settle();
    this.setTool('select');
    if (this.#document.elements.size === 0) this.#restoreBoard(elements, settings);
    else this.#addBoard(elements, settings);
  }

  #restoreBoard(elements: readonly CanvasElement[], settings: BoardSettings): void {
    // What the saved board never chose goes back to missing here too.
    const missing = Object.keys(this.#document.settings).map((key) => [key, undefined]);
    const next: Partial<BoardSettings> = { ...Object.fromEntries(missing), ...settings };
    this.#gridChoice = null;
    // A setting that still waits for its font is older than this.
    this.#settingCalls.clear();
    const copies = cloneElements(elements, { x: 0, y: 0 }, 0, true);
    this.#write((document) => document.changeSettings(next, copies));
    this.zoomToFit();
  }

  #addBoard(elements: readonly CanvasElement[], { font }: BoardSettings): void {
    // The size of a text is the size that it has in the font of its board.
    const { measure } = this.#font;
    const sized =
      font === this.#document.settings.font
        ? elements
        : elements.map((element) => measuredAgain(element, measure));
    // The ends of an attached arrow are where its elements are, and not where the file has them.
    const byId = new Map(sized.map((element) => [element.id, element]));
    const bounds = unionBounds(
      sized.map((element) =>
        shapeBounds(
          element.type === 'arrow' ? resolveArrow(element, (id) => byId.get(id)) : element,
        ),
      ),
    );
    if (!bounds) return;
    const middle = screenToWorld(this.#camera, this.#center());
    this.#insert(sized, {
      x: middle.x - (bounds.minX + bounds.maxX) / 2,
      y: middle.y - (bounds.minY + bounds.maxY) / 2,
    });
  }

  undo(): void {
    this.#settle();
    this.#write((document) => document.undo(), 'undo');
  }

  redo(): void {
    this.#settle();
    this.#write((document) => document.redo(), 'redo');
  }

  /** Opens the text editor when only one element is selected, and it can have text. */
  editSelection(): void {
    const [element, ...others] = this.selectedElements;
    if (element && others.length === 0) this.#edit(element);
  }

  /** The same for one element of a group. */
  editElement(id: string): void {
    this.#settle();
    const element = this.#scene.get(id);
    if (element) this.#edit(element);
  }

  updateText(text: string): void {
    if (this.#state.type !== 'editing') return;
    const { element } = this.#state;
    // A shape only gets the size that its text needs in the end, and not what it needed on the way.
    const saved = isWrittenOn(element) ? this.#document.elements.get(element.id) : undefined;
    const base = saved && isEditable(saved) ? saved : element;
    this.#send({ type: 'input', element: withText(base, text, this.#font.measure) });
  }

  finishEditing(): void {
    if (this.#state.type === 'editing') this.#send({ type: 'submit' });
  }

  // State

  get #camera(): Camera {
    return this.store.getState().camera;
  }

  get #size(): Size {
    return this.store.getState().size;
  }

  #center(): Point {
    return { x: this.#size.width / 2, y: this.#size.height / 2 };
  }

  #setCamera(camera: Camera): void {
    if (this.#pointer)
      this.#pointer = { ...this.#pointer, world: screenToWorld(camera, this.#pointer.screen) };
    this.store.setState({ camera });
    this.#invalidateScene();
  }

  #setPointer(pointer: Pointer | null): void {
    this.#pointer = pointer;
    for (const listener of this.#pointerListeners) listener();
  }

  /**
   * Only these. See `#withGroups` for the rest of their groups. Someone else may have deleted an
   * element between pressing and releasing the button.
   */
  #select(ids: Iterable<string>): void {
    const { elements } = this.#document;
    this.#point = null;
    this.#setSelection(new Set([...ids].filter((id) => elements.has(id))));
    this.#requestFrame();
  }

  #deselect(id: string): void {
    const group = new Set(this.#scene.groupOf(id));
    this.#select([...this.store.getState().selection].filter((each) => !group.has(each)));
  }

  #setSelection(selection: ReadonlySet<string>): void {
    const { elements } = this.#document;
    this.store.setState({
      selection,
      arrangeable: arrangeableOf(elementsOf(selection, elements), elements),
    });
  }

  /**
   * Adds the other elements of their groups. Locked ones only when someone chose the group itself,
   * and not by selecting an area. The given ids come last, as the ones that were just chosen.
   */
  #withGroups(ids: Iterable<string>, locked = false): Iterable<string> {
    if (!this.#scene.hasGroups) return ids;
    const chosen = [...ids];
    const groups = new Set<string>();
    const all = new Set<string>();
    for (const id of chosen) {
      const groupId = this.#scene.get(id)?.groupId;
      if (!groupId || groups.has(groupId)) continue;
      groups.add(groupId);
      for (const member of this.#scene.groupOf(id))
        if (locked || !this.#scene.get(member)?.locked) all.add(member);
    }
    for (const id of chosen) {
      all.delete(id);
      all.add(id);
    }
    return all;
  }

  /**
   * The only way to the document. Together with the check in `#send`, which keeps gestures and the
   * text editor from starting, it stops viewers however they ask: mouse, keyboard or palette.
   */
  #write(change: (document: BoardDocument) => void, cause: ChangeCause = 'edit'): boolean {
    if (this.store.getState().readOnly) return false;
    this.#cause = cause;
    try {
      change(this.#document);
    } finally {
      this.#cause = 'someoneElse';
    }
    return true;
  }

  /**
   * Ends what is in progress before another action: text and moves with the arrow keys are kept, and
   * a drag is dropped.
   */
  #settle(): void {
    this.finishEditing();
    this.finishNudge();
    if (this.#state.type !== 'idle') this.#send({ type: 'cancel' });
  }

  /** Of the next element, on top of the others. */
  #newIdentity() {
    return { id: crypto.randomUUID(), z: this.#scene.topZ + 1 };
  }

  #addArrow(tool: ArrowTool): void {
    const [from, to, ...others] = this.selectedElements;
    const connects = from && to && others.length === 0 && canBind(from) && canBind(to);
    const middle = screenToWorld(this.#camera, this.#center());
    const { x, y } = freePlace(
      middle,
      this.elementsInView.filter((element) => !isFrame(element)),
    );
    const ends = {
      start: connects ? boxCenter(from) : { x: x - NEW_ARROW_LENGTH / 2, y },
      end: connects ? boxCenter(to) : { x: x + NEW_ARROW_LENGTH / 2, y },
      startBinding: connects ? from.id : null,
      endBinding: connects ? to.id : null,
    };
    const arrow = newArrow(tool, this.#newIdentity(), ends, this.store.getState().styles);
    this.store.setState({ tool: 'select' });
    // One that connects is where its elements are.
    const placed = connects ? [arrow] : this.#placeNew([arrow]);
    if (this.#write((document) => document.change(placed))) this.#select([arrow.id]);
  }

  #insert(elements: readonly CanvasElement[], offset: Point): void {
    if (elements.length === 0) return;
    const clones = cloneElements(elements, offset, this.#scene.topZ);
    const copies = this.#placeNew(clones);
    if (!this.#write((document) => document.change(copies))) return;
    this.#select(copies.map((element) => element.id));
  }

  /** Elements that are not on the board yet. A copy stays in the copy of its frame. */
  #placeNew(elements: readonly CanvasElement[]): CanvasElement[] {
    const board = new Scene([...this.#scene.frames, ...elements]);
    const placed = new Set(
      elements.filter(isFrame).flatMap((frame) => contentOf(frame, board).map(({ id }) => id)),
    );
    const placements = placeByMiddle(
      elements.filter(({ id }) => !placed.has(id)),
      board,
    );
    return withFrames(elements, placements, board.get);
  }

  #edit(element: CanvasElement, isNew = false): void {
    if (!isEditable(element) || element.locked) return;
    this.#originalText = typedTextOf(element);
    // On screen, an attached arrow has ends that are not the ones in the document.
    const saved = this.#document.elements.get(element.id);
    const edited = saved && isEditable(saved) ? saved : element;
    this.#send({ type: 'edit', element: edited, isNew });
  }

  /** The open text editor has something else than when it opened. */
  get #hasTyped(): boolean {
    return (
      this.#state.type === 'editing' && typedTextOf(this.#state.element) !== this.#originalText
    );
  }

  #send(event: Event): void {
    const before = this.#state;
    const { state, commands } = transition(before, event);
    if (this.store.getState().readOnly && isEditing(state)) return;
    this.#state = state;
    if (isGesture(state) && !isGesture(before)) this.#beginGesture(state);
    for (const command of commands) this.#run(command);

    // Read again, because finishing a gesture can open the text editor.
    if (this.#state.type === 'editing') this.#preview([this.#state.element]);
    // Finishing already cleared these. What is left was cancelled.
    if (this.#state.type === 'idle') this.#rollBack();
    const editing = this.#state.type === 'editing' ? this.#state.element : null;
    if (editing !== this.store.getState().editing) {
      this.store.setState({
        editing,
        hasTyped: this.#hasTyped,
      });
      this.#invalidateScene();
    }
    this.#requestFrame();
  }

  #run(command: Command): void {
    const { selection } = this.store.getState();
    switch (command.type) {
      case 'select':
        this.#select(
          this.#withGroups(command.additive ? [...selection, command.id] : [command.id], true),
        );
        break;
      case 'deselect':
        this.#deselect(command.id);
        break;
      case 'clearSelection':
        this.#select([]);
        break;
      case 'selectPoint':
        this.#selectPoint(command.point);
        break;
      case 'pan':
        this.#setCamera(panBy(this.#camera, command.delta));
        break;
      case 'point':
        if (command.isNew) this.laser.clear();
        this.laser.add(command.path, this.#camera.zoom);
        break;
      case 'dropTrail':
        this.laser.clear();
        break;
      case 'finishGesture':
        this.#finishGesture(command.gesture);
        break;
      case 'finishEditing':
        this.#finishEditing(command.element, command.isNew);
        break;
    }
  }

  #beginGesture(gesture: Gesture): void {
    const selectionBefore = this.store.getState().selection;
    if (gesture.type === 'drawing') this.#select([]);
    this.#point = null;
    // The eraser has nothing to do with what is selected.
    const selected = gesture.type === 'erasing' ? [] : this.#unlocked;
    const content = gesture.type === 'moving' ? this.#readContent(selected) : [];
    const along = new Set(content.flatMap(({ moving }) => moving.map(({ id }) => id)));
    const inside = new Set(content.flatMap(({ ids }) => [...ids]));
    const moving = new Set([...selected.map(({ id }) => id), ...along]);
    const { grid, styles } = this.store.getState();
    const carried = carriedArrows(moving, this.#document.elements, this.#onScreen);
    const view = visibleBounds(this.#camera, this.#size);
    const elements = [...selected, ...carried];
    const { frames } = this.#scene;
    this.#session = {
      selectionBefore,
      theirs: new Map(),
      result: null,
      erased: new Set(),
      swept: 0,
      content,
      context: {
        elements,
        carried: new Set(carried.map(({ id }) => id)),
        along,
        // The arrow keys show nothing on the way.
        placed:
          gesture.type === 'moving' && !gesture.byKeys && frames.length > 0
            ? this.#placedBounds(detached({ elements, along }, selected), inside)
            : [],
        frame: selectionFrame(selected),
        snapTargets: this.#scene
          .query(view)
          .filter(
            (element) =>
              !moving.has(element.id) && !inside.has(element.id) && isSnapTarget(element),
          )
          .map(shapeBounds),
        grid,
        zoom: this.#camera.zoom,
        scene: this.#scene,
        newElement: this.#newIdentity(),
        newFrameName: nextFrameName(frames),
        styles,
      },
    };
  }

  /** Of the frames among these, from the document. The index of the scene says where to look. */
  #readContent(elements: readonly CanvasElement[]): FrameContent[] {
    const { elements: saved } = this.#document;
    const get = (id: string) => saved.get(id);
    return elements.flatMap(({ id }) => {
      const frame = saved.get(id);
      if (!frame || !isFrame(frame)) return [];
      const content = contentOf(frame, this.#scene, get);
      const moving = content
        .filter((element) => movesAlong(element, get))
        .map((element) => (element.type === 'arrow' ? resolveArrow(element, get) : element));
      return { frame, ids: new Set(content.map((element) => element.id)), moving };
    });
  }

  /** Bounds of what can go into a frame at the end of a move, without what moves with its frame. */
  #placedBounds(moved: readonly CanvasElement[], inside: ReadonlySet<string>): Bounds[] {
    const members = moved.flatMap(({ id }) =>
      Array.from(this.#scene.groupOf(id)).flatMap((member) => this.#scene.get(member) ?? []),
    );
    // Later ones win, and an arrow that lets go has a place of its own.
    const board = new Scene([...members, ...moved]);
    const placed = moved.filter(({ id }) => !inside.has(id));
    return unitsOf(placed, board).map(({ bounds }) => bounds);
  }

  /** Shows the gesture at its current point, without touching the document. */
  #updateGesture(gesture: Gesture): void {
    if (!this.#session) return;
    const { context, theirs } = this.#session;
    if (gesture.type === 'marquee') {
      const area = marqueeBounds(gesture);
      const inside = this.#scene
        .query(area)
        .filter((element) => isUnlocked(element) && containsBounds(area, shapeBounds(element)))
        .map((element) => element.id);
      const kept = gesture.current.shift ? this.#session.selectionBefore : [];
      const next = new Set([...kept, ...this.#withGroups(inside)]);
      // Most steps of a marquee reach nothing new.
      const { selection } = this.store.getState();
      if (next.size !== selection.size || ![...next].every((id) => selection.has(id)))
        this.#setSelection(next);
      return;
    }
    if (gesture.type === 'erasing') {
      this.#sweep(gesture, this.#session);
      return;
    }
    let result = runGesture(gesture, context);
    if (theirs.size > 0) {
      const elements = result.elements.map((element) => {
        const before = context.elements.find(({ id }) => id === element.id);
        const changed = theirs.get(element.id);
        if (!before || !changed) return element;
        const next = rebase(before, element, changed);
        // It stays under the pointer, also when the pointer only moved along one axis.
        return gesture.type === 'moving' && isBox(element) && isBox(next)
          ? { ...next, x: element.x, y: element.y }
          : next;
      });
      result = { ...result, elements };
    }
    if (gesture.type === 'moving')
      result = { ...result, elements: this.#withContent(result.elements, this.#session) };
    this.#session.result = result;
    this.#preview(result.elements);
  }

  /**
   * The content goes as far as its frame goes from where the document has it now. So it keeps its
   * place in the frame, also when someone else moves an element of it, or the same frame.
   */
  #withContent(elements: readonly CanvasElement[], session: Session): readonly CanvasElement[] {
    session.content ??= this.#readContent(session.context.elements);
    if (session.content.length === 0) return elements;
    const byId = new Map(elements.map((element) => [element.id, element]));
    const all = [...elements];
    for (const { frame, moving } of session.content) {
      const moved = byId.get(frame.id);
      if (!moved || !isFrame(moved)) continue;
      const [x, y] = [moved.x - frame.x, moved.y - frame.y];
      // What is selected too moves with the selection.
      for (const element of moving) if (!byId.has(element.id)) all.push(translate(element, x, y));
    }
    return all;
  }

  /** What a finished gesture changes, with the frame that each element is in now. */
  #inFrames(gesture: Gesture, session: Session): readonly CanvasElement[] {
    const elements = session.result?.elements ?? [];
    const inside = new Set((session.content ?? []).flatMap(({ ids }) => [...ids]));
    const board = this.#scene;
    const placements: Placements = placeByMiddle(
      elements.filter(({ id }) => !inside.has(id)),
      board,
    );
    if (gesture.type === 'moving')
      for (const { frame } of session.content ?? []) leaveOut(frame.id, inside, board, placements);
    if (gesture.type === 'drawing' || gesture.type === 'resizing')
      for (const frame of elements.filter(isFrame))
        for (const [id, frameId] of placeUnder(frame, board.query(shapeBounds(frame)), board))
          placements.set(id, frameId);
    return withFrames(elements, placements, (id) => this.#document.elements.get(id));
  }

  /** Marks what the pointer touched since the last time, and fades it. */
  #sweep({ path }: Extract<Gesture, { type: 'erasing' }>, session: Session): void {
    const tolerance = ERASER_RADIUS / this.#camera.zoom;
    const marked: string[] = [];
    for (; session.swept < path.length; session.swept++) {
      const to = path[session.swept] as Point;
      const from = path[session.swept - 1] ?? to;
      for (const touched of touchedBy(this.#scene, from, to, tolerance)) {
        // Taking only the rest of its group would look like a mistake: what was touched does not fade.
        if (this.#document.elements.get(touched)?.locked) continue;
        for (const id of this.#scene.groupOf(touched)) {
          if (session.erased.has(id) || this.#document.elements.get(id)?.locked) continue;
          session.erased.add(id);
          marked.push(id);
        }
      }
    }
    if (marked.length > 0) this.#fade(marked);
  }

  /** Adds to the preview, so that a long path does not apply everything again for each element. */
  #fade(ids: readonly string[]): void {
    const faded = elementsOf(ids, this.#document.elements).map((element) => ({
      ...element,
      opacity: opacityOf(element) * ERASED_OPACITY,
    }));
    this.#applyToScene(faded, []);
    this.#previewed = new Set([...this.#previewed, ...ids]);
    this.#invalidateScene();
  }

  #finishGesture(gesture: Gesture): void {
    this.#updateGesture(gesture);
    const session = this.#session;
    this.#session = null;
    if (!session || gesture.type === 'marquee') return;
    if (gesture.type === 'erasing') {
      // The document no longer has them, so there is nothing to put back.
      this.#previewed = new Set();
      this.#remove(session.erased, 'erase');
      return;
    }
    const drawn = gesture.type === 'drawing';
    // Drawing many strokes in a row is common. Many boxes are not.
    if (drawn && !isBrush(gesture.tool)) this.store.setState({ tool: 'select' });

    if (drawn && (gesture.tool === 'text' || gesture.tool === 'code')) {
      const { newElement } = session.context;
      const { styles } = this.store.getState();
      const { world } = gesture.current;
      this.#edit(newText(gesture.tool, newElement, world, styles, this.#font.measure), true);
      return;
    }

    const elements = this.#inFrames(gesture, session);
    const [first] = elements;
    // The note is saved together with its text, as one step.
    if (drawn && first?.type === 'sticky') {
      this.#edit(first, true);
      return;
    }
    this.#previewed = new Set();
    const cause = isMovingByKeys(gesture) ? 'move' : 'edit';
    this.#write((document) => document.change(elements), cause);
    // A short press can end before a frame was drawn.
    if (cause === 'move' && this.#focused !== null) this.#reveal(this.#focused);
    if (drawn && !isBrush(gesture.tool) && first) this.#select([first.id]);
  }

  #finishEditing(element: EditableElement, isNew: boolean): void {
    this.#previewed = new Set();
    if (isWrittenOn(element)) {
      this.#finishWriting(element);
      return;
    }
    // A text with nothing in it would be there but impossible to see, and empty code is of no use.
    if (!isKeptEmpty(element) && typedTextOf(element).trim() === '') {
      this.#applyToScene([], [element.id]);
      if (!isNew) {
        this.#select([element.id]);
        this.deleteSelection();
      }
      this.#invalidateScene();
      return;
    }
    const finished = isNew ? this.#placeNew([element]) : [element];
    this.#write((document) => document.change(finished));
    this.#select(this.#withGroups([element.id], true));
  }

  /** Writes only the text, and the size when it needs more, on top of what is saved. */
  #finishWriting(element: CanvasElement): void {
    const saved = this.#document.elements.get(element.id);
    const typed = typedTextOf(element);
    const text = isFrame(element) || typed.trim() === '' ? typed.trim() : typed;
    if (!saved || !isEditable(saved)) return;
    if (typed === this.#originalText || text === typedTextOf(saved))
      this.#applyToScene([saved], []);
    else this.#write((document) => document.change([withText(saved, text, this.#font.measure)]));
    this.#select(this.#withGroups([element.id], true));
    this.#invalidateScene();
  }

  #preview(elements: readonly CanvasElement[]): void {
    const next = new Set(elements.map((element) => element.id));
    const { changed, removed } = this.#originals(
      [...this.#previewed].filter((id) => !next.has(id)),
    );
    this.#applyToScene([...changed, ...elements], removed);
    this.#previewed = next;
    this.#invalidateScene();
  }

  #rollBack(): void {
    if (this.#session) {
      this.#select(this.#withGroups(this.#session.selectionBefore));
      this.#session = null;
    }
    if (this.#previewed.size > 0) this.#preview([]);
  }

  #applyToScene(changed: readonly CanvasElement[], removed: readonly string[]): void {
    this.#scene.apply(changed, removed);
    this.#painter.apply(changed, removed);
    this.#prepareCode(changed);
  }

  /** Code is plain until its font and its colors arrive. A worker does the same for itself. */
  #prepareCode(elements: Iterable<CanvasElement>): void {
    if (!needsCode(elements)) return;
    void prepareCode().then(() => !this.#abort.signal.aborted && this.#invalidateScene());
  }

  #originals(ids: readonly string[]): DocumentChange {
    const changed: CanvasElement[] = [];
    const removed: string[] = [];
    for (const id of ids) {
      const element = this.#document.elements.get(id);
      if (element) changed.push(element);
      else removed.push(id);
    }
    return { changed, removed };
  }

  #onDocumentChange({ changed, removed }: DocumentChange): void {
    this.#applyToScene(changed, removed);
    const { elements, settings, canUndo, canRedo } = this.#document;
    const { selection, settings: settingsBefore } = this.store.getState();
    // Its points may not be the same ones now.
    if (changed.some(({ id }) => selection.has(id))) this.#point = null;
    if (settings !== settingsBefore) {
      // Someone turned the grid of the board on or off, which counts more than an old choice.
      if (settings.grid !== settingsBefore.grid) this.#gridChoice = null;
      this.store.setState({ settings, grid: this.#gridChoice ?? settings.grid });
      // Also for a look that someone else chose, and by undoing one.
      if (settings.look !== settingsBefore.look)
        this.store.setState(({ styles }) => ({
          styles: stylesWithLook(styles, settingsBefore.look, settings.look),
        }));
      if (settings.font !== settingsBefore.font) this.#applyFont();
      this.#invalidateScene();
    }
    this.store.setState({
      elementCount: elements.size,
      canUndo,
      canRedo,
    });
    this.#adaptSelection(changed, removed);
    if (changed.length > 0 || removed.length > 0) this.#invalidateScene();
    this.#adaptGesture(changed, new Set(removed));
    this.#adaptText(changed, new Set(removed));
    if (changed.length === 0 && removed.length === 0) return;
    for (const listener of this.#changeListeners) listener({ changed, removed }, this.#cause);
  }

  /** Without what is gone, and with what joined a group that is selected. */
  #adaptSelection(changed: readonly CanvasElement[], removed: readonly string[]): void {
    const { selection } = this.store.getState();
    if (selection.size === 0) return;
    const { elements } = this.#document;
    let next = selection;
    if (removed.some((id) => selection.has(id)))
      next = new Set([...selection].filter((id) => elements.has(id)));
    if (changed.some(({ groupId }) => groupId)) {
      const all = new Set(this.#withGroups(next));
      if (all.size > next.size) next = all;
    }
    // Also when they are the same ones, because a lock or a group can be what changed.
    if (next !== selection || changed.some(({ id }) => selection.has(id))) this.#setSelection(next);
  }

  /**
   * This user's own changes come after the gesture, so one in the middle is from someone else. The
   * gesture wins over what it changes and keeps the rest. A deletion or a lock wins over the gesture.
   */
  #adaptGesture(changed: readonly CanvasElement[], removed: ReadonlySet<string>): void {
    const session = this.#session;
    if (!session) return;
    if (this.#state.type === 'erasing') {
      this.#adaptMarks(session.erased, changed, removed);
      return;
    }
    const { context, selectionBefore, theirs } = session;
    if (changed.length > 0 || removed.size > 0) session.content = null;
    const ids = new Set(context.elements.map((element) => element.id));
    for (const element of changed) if (ids.has(element.id)) theirs.set(element.id, element);
    const locked = changed.filter((element) => !isUnlocked(element)).map(({ id }) => id);
    const lost = new Set([...removed, ...locked]);
    const hasContent = context.along.size > 0;
    if (lost.size === 0 && !hasContent) return;
    session.selectionBefore = new Set([...selectionBefore].filter((id) => !removed.has(id)));
    const left = context.elements.filter((element) => !lost.has(element.id));
    if (left.length === context.elements.length && !hasContent) return;
    session.content = this.#state.type === 'moving' ? this.#readContent(left) : null;
    const along = new Set(
      (session.content ?? []).flatMap(({ moving }) => moving.map(({ id }) => id)),
    );
    // An arrow only goes along while both of its elements do.
    const leftIds = new Set([...left.map(({ id }) => id), ...along]);
    const elements = left.filter(
      (element) =>
        !context.carried.has(element.id) ||
        (element.type === 'arrow' &&
          leftIds.has(element.startBinding ?? '') &&
          leftIds.has(element.endBinding ?? '')),
    );
    session.context = { ...context, elements, along };
    if (elements.length === 0 && this.#state.type !== 'marquee') this.#send({ type: 'cancel' });
  }

  /**
   * A deletion or a lock takes the mark away. Any other change keeps it, and the element has to be
   * faded again, because the scene now shows what the document has.
   */
  #adaptMarks(
    erased: Set<string>,
    changed: readonly CanvasElement[],
    removed: ReadonlySet<string>,
  ): void {
    for (const id of removed) erased.delete(id);
    const again: string[] = [];
    for (const element of changed) {
      if (!erased.has(element.id)) continue;
      if (isUnlocked(element)) again.push(element.id);
      // The scene already shows it as it is.
      else erased.delete(element.id);
    }
    this.#previewed = new Set(erased);
    if (again.length > 0) this.#fade(again);
  }

  /**
   * The same for the text editor: what was typed wins, and the rest follows the other person. A lock
   * closes it, and keeps what was typed before.
   */
  #adaptText(changed: readonly CanvasElement[], removed: ReadonlySet<string>): void {
    if (this.#state.type !== 'editing') return;
    const { id } = this.#state.element;
    const text = typedTextOf(this.#state.element);
    const theirs = changed.find((element) => element.id === id);
    if (!theirs && !removed.has(id)) return;
    const typed = this.#hasTyped;
    // Saving a text with nothing in it would delete the element.
    const isKept = typed && ((theirs && isKeptEmpty(theirs)) || text.trim() !== '');
    if (!theirs || !isEditable(theirs) || (theirs.locked && !isKept)) {
      this.#send({ type: 'cancel' });
      return;
    }
    if (!typed) this.#originalText = typedTextOf(theirs);
    this.#send({
      type: 'input',
      element: typed ? withText(theirs, text, this.#font.measure) : theirs,
    });
    // The document cannot take a change while it reports one.
    if (theirs.locked) queueMicrotask(() => this.#finishLockedText(id));
  }

  /** On top of the newest version, because the copy in the editor could undo the lock. */
  #finishLockedText(id: string): void {
    if (this.#abort.signal.aborted || this.#state.type !== 'editing') return;
    const { element } = this.#state;
    const saved = this.#document.elements.get(id);
    if (element.id !== id || !saved?.locked || !isEditable(saved)) return;
    this.#send({
      type: 'input',
      element: withText(saved, typedTextOf(element), this.#font.measure),
    });
    this.finishEditing();
  }

  // Drawing

  /** Moves the camera as little as possible, and not at all when the element is already in view. */
  #reveal(id: string): void {
    const element = this.#scene.get(id);
    if (!element) return;
    const { width, height } = this.#size;
    const { zoom } = this.#camera;
    const bounds = shapeBounds(element);
    const view = visibleBounds(this.#camera, this.#size);
    const paddingX = Math.min(REVEAL_PADDING, width / 4) / zoom;
    const paddingY = Math.min(REVEAL_PADDING, height / 4) / zoom;
    const [left, right] = [view.minX + paddingX, view.maxX - paddingX];
    const [top, bottom] = [view.minY + paddingY, view.maxY - paddingY];
    if (bounds.maxX - bounds.minX > right - left || bounds.maxY - bounds.minY > bottom - top) {
      if (!containsBounds(view, bounds))
        this.#setCamera(fitBounds(bounds, this.#size, FIT_PADDING));
      return;
    }
    const x = Math.min(bounds.minX - left, 0) || Math.max(bounds.maxX - right, 0);
    const y = Math.min(bounds.minY - top, 0) || Math.max(bounds.maxY - bottom, 0);
    if (x !== 0 || y !== 0)
      this.#setCamera({ ...this.#camera, x: this.#camera.x + x, y: this.#camera.y + y });
  }

  #resize(): void {
    const { clientWidth: width, clientHeight: height } = this.#layers.overlay;
    const first = this.#size.width === 0 || this.#size.height === 0;
    this.store.setState({ size: { width, height } });
    // The first measured size decides the starting view. Later ones keep the camera where it is.
    const { bounds } = this.#scene;
    if (first && bounds) this.#setCamera(centerOn(bounds, this.#size, 1));
    this.#invalidateScene();
  }

  #invalidateScene(): void {
    this.#sceneDirty = true;
    this.#requestFrame();
  }

  /** However many events arrive, there is at most one draw per frame. */
  #requestFrame(): void {
    if (this.#frame !== 0) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#draw();
    });
  }

  #draw(): void {
    if (isGesture(this.#state)) this.#updateGesture(this.#state);
    if (isMovingByKeys(this.#state) && this.#focused !== null) this.#reveal(this.#focused);
    // The gesture may have asked for another frame, and this one already covers it.
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;

    const { camera, size, grid, editing, selection, settings } = this.store.getState();
    // Read on every draw, because the theme can change.
    const colors = this.colors;
    const look = lookOf(settings);
    this.#layers.root.style.backgroundColor =
      settings.background === 'auto' ? '' : settings.background;
    const unlocked = this.#unlocked;
    const handles = this.#handles(unlocked);
    const hoveredHandle = this.#pointer && handleAt(handles, this.#pointer.screen);
    const { result } = this.#session ?? {};
    this.#painter.draw({
      size,
      pixelRatio: window.devicePixelRatio,
      camera,
      scene: this.#sceneDirty
        ? {
            style: {
              textColor: colors.text,
              gridColor: colors.grid,
              gridMajor: settings.gridColor !== 'auto' && settings.gridStyle === undefined,
              gridStyle: settings.gridStyle ?? 'lines',
              look,
            },
            font: settings.font,
            sansFont: this.#sansFont,
            grid,
            editingId: editing?.id ?? null,
          }
        : null,
      overlay: {
        highlighted:
          result?.bindTarget ??
          result?.into ??
          this.#focused ??
          (hoveredHandle ? null : (this.#hovered()?.id ?? null)),
        selected: editing ? NOTHING : selection,
        frame: selectionFrame(unlocked.length > 0 ? unlocked : this.selectedElements),
        handles: this.#outsideOfText(handles),
        point: this.#point,
        marquee: this.#state.type === 'marquee' ? marqueeBounds(this.#state) : null,
        guides: result?.guides ?? [],
        style: { accent: colors.accent, guide: colors.guide, handleFill: colors.handle, look },
      },
    });
    this.#sceneDirty = false;
    this.#layers.overlay.style.cursor = this.#cursor(hoveredHandle);
  }

  #handles(unlocked: readonly CanvasElement[]): HandlePosition[] {
    const { readOnly, tool } = this.store.getState();
    if (readOnly) return [];
    const resting = this.#state.type === 'idle' || this.#state.type === 'pressing';
    return resting && tool === 'select' ? selectionHandles(unlocked, this.#camera) : [];
  }

  /** The handle that bends an arrow still works under its text, but would cover the letters. */
  #outsideOfText(handles: readonly HandlePosition[]): readonly HandlePosition[] {
    const [arrow] = this.#unlocked;
    const gap = arrow && labelGap(arrow, this.#font.measure);
    if (!gap) return handles;
    return handles.filter(({ handle, screen }) => {
      if (typeof handle !== 'object' || !handle.isNew) return true;
      const { x, y } = screenToWorld(this.#camera, screen);
      return !containsBounds(gap, { minX: x, minY: y, maxX: x, maxY: y });
    });
  }

  #hovered(): CanvasElement | null {
    if (this.#state.type !== 'idle' || !this.#pointer || this.#spaceHeld) return null;
    const { tool } = this.store.getState();
    if (tool === 'select') return this.#elementAt(this.#pointer.world);
    // Shows what the arrow would start from.
    return isArrowTool(tool) ? this.#scene.hitTest(this.#pointer.world, 0, canBind, true) : null;
  }

  #elementAt(world: Point): CanvasElement | null {
    const hit = this.#scene.hitTest(world, HIT_TOLERANCE / this.#camera.zoom);
    if (hit) return hit;
    // Once it is selected, a shape without a fill can be dragged from its inside.
    const { selection } = this.store.getState();
    return this.#scene.hitTest(world, 0, ({ id }) => selection.has(id), true);
  }

  #cursor(handle: HandlePosition | null): string {
    if (
      this.#state.type === 'panning' ||
      this.#state.type === 'rotating' ||
      this.#state.type === 'bending'
    )
      return 'grabbing';
    if (this.#spaceHeld) return 'grab';
    // Nothing goes along when all of it is locked.
    if (this.#state.type === 'moving')
      return this.#session?.context.elements.length === 0 ? '' : 'move';
    if (this.#state.type === 'resizing') return this.#layers.overlay.style.cursor;
    const { tool } = this.store.getState();
    if (tool === 'eraser') return ERASER_CURSOR;
    if (tool !== 'select') return tool === 'text' ? 'text' : 'crosshair';
    return handle?.cursor ?? '';
  }

  // Input

  #listen(): void {
    const { signal } = this.#abort;
    const { root, overlay } = this.#layers;

    // Not passive: without preventDefault the browser zooms the page or goes back in history.
    root.addEventListener('wheel', (event) => this.#onWheel(event), { signal, passive: false });
    // Only Safari has these. Since version 15 it also sends the wheel with ctrlKey, but not for the
    // ones that are prevented, so the zoom happens once in every version.
    for (const type of ['gesturestart', 'gesturechange', 'gestureend'])
      root.addEventListener(type, (event) => this.#onTrackpadPinch(event as TrackpadPinchEvent), {
        signal,
        passive: false,
      });

    overlay.addEventListener('pointerdown', (event) => this.#onPointerDown(event), { signal });
    overlay.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerType === 'touch' ? this.#moveFinger(event) : this.#fingers.pinched) return;
        if (this.#activePointer !== null && this.#activePointer !== event.pointerId) return;
        const pointer = this.#toPointer(event);
        this.#setPointer(pointer);
        if (this.#activePointer === null) {
          this.#requestFrame();
          return;
        }
        const coalesced = event.getCoalescedEvents?.() ?? [];
        const path = (coalesced.length > 0 ? coalesced : [event]).map(
          (each) => this.#toPointer(each).world,
        );
        this.#send({ type: 'move', pointer, path });
      },
      { signal },
    );
    overlay.addEventListener(
      'pointerup',
      (event) => {
        this.#liftFinger(event.pointerId);
        if (this.#activePointer !== event.pointerId) return;
        this.#activePointer = null;
        this.#send({ type: 'up', pointer: this.#toPointer(event) });
      },
      { signal },
    );
    // The second one also fires after a normal release, when there is nothing left to cancel.
    for (const type of ['pointercancel', 'lostpointercapture'] as const)
      overlay.addEventListener(
        type,
        (event) => {
          this.#liftFinger(event.pointerId);
          if (this.#activePointer !== event.pointerId) return;
          this.#activePointer = null;
          this.#send({ type: 'cancel' });
        },
        { signal },
      );
    overlay.addEventListener(
      'pointerleave',
      (event) => {
        // One of several fingers, or the palm of the hand that draws.
        const isPalm = event.pointerType === 'touch' && this.#activePointer !== null;
        if (isPalm || this.#fingers.count > 0) return;
        this.#setPointer(null);
        this.#requestFrame();
      },
      { signal },
    );
    overlay.addEventListener(
      'dblclick',
      (event) => {
        if (this.store.getState().tool !== 'select') return;
        const { screen, world } = this.#toPointer(event);
        const handle = handleAt(this.#handles(this.#unlocked), screen)?.handle;
        if (typeof handle === 'object') {
          // The place for a new point is where the text of the arrow goes.
          const [arrow] = this.#unlocked;
          if (handle.isNew && arrow) this.#edit(arrow);
          else this.#removePoint(handle.point);
          return;
        }
        // Inside of a shape without a fill, when nothing else is there.
        const element = this.#elementAt(world) ?? this.#scene.hitTest(world, 0, isShape, true);
        if (element) this.#edit(element);
      },
      { signal },
    );

    window.addEventListener(
      'keydown',
      (event) => {
        // On a focused control, space activates it. In a dialog, it scrolls.
        if (event.code !== 'Space' || isControl(event.target)) return;
        event.preventDefault();
        this.#setSpaceHeld(true);
      },
      { signal },
    );
    window.addEventListener(
      'keyup',
      (event) => {
        if (event.code === 'Space') this.#setSpaceHeld(false);
        if (event.key.startsWith('Arrow')) this.finishNudge();
      },
      { signal },
    );
    // Text and grid use the theme's colors, and a canvas does not restyle itself.
    window
      .matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', () => this.#invalidateScene(), { signal });
    // A hidden page gets no frames, and the others would keep seeing the trail.
    document.addEventListener('visibilitychange', () => document.hidden && this.laser.clear(), {
      signal,
    });
    // The keyup goes to another window if the user switches while holding a key.
    window.addEventListener(
      'blur',
      () => {
        this.#setSpaceHeld(false);
        this.finishNudge();
        this.#forgetFingers();
      },
      { signal },
    );
  }

  #onPointerDown(event: PointerEvent): void {
    if (event.pointerType === 'touch') {
      if (this.#putFinger(event)) return;
    } else if (this.#fingers.count > 0) {
      if (event.pointerType !== 'pen') return;
      // The palm of the hand often rests on the screen before the pen does.
      this.#forgetFingers();
    }
    const pan = event.button === 1 || (event.button === 0 && this.#spaceHeld);
    if ((event.button !== 0 && !pan) || this.#activePointer !== null) return;
    // Stops the autoscroll of the middle button on Windows.
    if (pan) event.preventDefault();
    this.finishEditing();
    this.finishNudge();
    this.#selectionBeforeFinger = this.store.getState().selection;
    this.#activePointer = event.pointerId;
    this.#layers.overlay.setPointerCapture(event.pointerId);
    const pointer = this.#toPointer(event);
    this.#setPointer(pointer);
    this.#send({
      type: 'down',
      pointer,
      tool: this.store.getState().tool,
      target: this.#targetAt(pointer),
      pan,
    });
  }

  /** Returns whether that is all, because this is not the only finger. */
  #putFinger(event: PointerEvent): boolean {
    // The first finger on the screen, so any other one left without saying it.
    if (event.isPrimary) this.#forgetFingers();
    // The palm of the hand while a pen draws, or a finger while a mouse drags.
    if (this.#fingers.count === 0 && this.#activePointer !== null) return true;
    const starts = this.#fingers.down(event.pointerId, this.#toPointer(event).screen);
    if (starts) {
      this.#layers.overlay.setPointerCapture(event.pointerId);
      this.#startPinch();
    }
    return this.#fingers.pinched;
  }

  /** Drops what the first finger started. */
  #startPinch(): void {
    this.#settle();
    // Also one that was finished and is still going away.
    this.laser.clear();
    if (this.#activePointer !== null) {
      this.#activePointer = null;
      if (this.store.getState().selection !== this.#selectionBeforeFinger)
        this.#select(this.#withGroups(this.#selectionBeforeFinger));
    }
    this.#send({ type: 'pinch' });
    // The cursor that the others see stays between the two fingers.
    const screen = this.#fingers.middle;
    if (!screen) return;
    const world = screenToWorld(this.#camera, screen);
    this.#setPointer({ screen, world, shift: false, mod: false });
  }

  /** Returns whether that is all, because this finger does not draw. */
  #moveFinger(event: PointerEvent): boolean {
    if (!this.#fingers.has(event.pointerId)) return true;
    this.#fingers.move(event.pointerId, this.#toPointer(event).screen);
    if (!this.#fingers.pinched) return false;
    // Each finger sends its own events, and the camera moves once for all of them.
    if (this.#pinchFrame === 0)
      this.#pinchFrame = requestAnimationFrame(() => {
        this.#pinchFrame = 0;
        // Now, and not in the next frame, which would leave the board behind the fingers.
        if (!this.#abort.signal.aborted && this.#applyPinch()) this.#draw();
      });
    return true;
  }

  #applyPinch(): boolean {
    const move = this.#fingers.take();
    // Escape or a shortcut can end the pinch before the fingers do.
    if (!move || this.#state.type !== 'pinching') return false;
    if (this.#pointer) this.#pointer = { ...this.#pointer, screen: move.to };
    this.#setCamera(pinchBy(this.#camera, move));
    return true;
  }

  #liftFinger(id: number): void {
    if (!this.#fingers.has(id)) return;
    this.#applyPinch();
    this.#fingers.up(id);
    if (this.#fingers.count === 0 && this.#state.type === 'pinching')
      this.#send({ type: 'cancel' });
  }

  /** They may be gone, and one that is counted but not there would turn the next one into a pinch. */
  #forgetFingers(): void {
    if (this.#fingers.count === 0) return;
    this.#fingers.clear();
    this.#activePointer = null;
    this.#settle();
    this.#setPointer(null);
    this.#requestFrame();
  }

  #targetAt({ screen, world }: Pointer): Target {
    const handle = handleAt(this.#handles(this.#unlocked), screen);
    if (handle) return { type: 'handle', handle: handle.handle };
    const element = this.#elementAt(world);
    if (!element) return { type: 'canvas' };
    const selected = this.store.getState().selection.has(element.id);
    return { type: 'element', id: element.id, selected };
  }

  #setSpaceHeld(held: boolean): void {
    if (this.#spaceHeld === held) return;
    this.#spaceHeld = held;
    this.#requestFrame();
  }

  #onWheel(event: WheelEvent): void {
    event.preventDefault();
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? WHEEL_LINE_HEIGHT
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? this.#size.height
          : 1;
    const deltaX = event.deltaX * unit;
    const deltaY = event.deltaY * unit;
    // Browsers report a trackpad pinch as a wheel event with ctrlKey set.
    if (event.ctrlKey || event.metaKey) {
      const factor = Math.exp(-clamp(deltaY, -MAX_ZOOM_DELTA, MAX_ZOOM_DELTA) * 0.01);
      const { screen } = this.#toPointer(event);
      this.#setCamera(zoomAt(this.#camera, screen, this.#camera.zoom * factor));
    } else {
      this.#setCamera(panBy(this.#camera, { x: -deltaX, y: -deltaY }));
    }
  }

  #onTrackpadPinch(event: TrackpadPinchEvent): void {
    // Or Safari zooms the page.
    event.preventDefault();
    if (event.type === 'gesturestart') {
      // On an iPad, fingers on the screen send these too, and the board already follows them.
      const isTouch = this.#fingers.count > 0 || this.#activePointer !== null;
      this.#trackpadScale = isTouch ? null : 1;
      return;
    }
    const before = this.#trackpadScale;
    if (before !== null && event.scale > 0) {
      const { left, top } = this.#layers.overlay.getBoundingClientRect();
      const { x, y } = this.#center();
      const anchor = { x: (event.clientX ?? x + left) - left, y: (event.clientY ?? y + top) - top };
      this.#setCamera(zoomAt(this.#camera, anchor, (this.#camera.zoom * event.scale) / before));
      this.#trackpadScale = event.scale;
    }
    if (event.type === 'gestureend') this.#trackpadScale = null;
  }

  #toPointer(event: MouseEvent): Pointer {
    const { left, top } = this.#layers.overlay.getBoundingClientRect();
    const screen = { x: event.clientX - left, y: event.clientY - top };
    return {
      screen,
      world: screenToWorld(this.#camera, screen),
      shift: event.shiftKey,
      mod: event.ctrlKey || event.metaKey,
    };
  }
}

function marqueeBounds({ start, current }: Gesture): Bounds {
  // Two points always have bounds.
  return boundsOfPoints([start.world, current.world]) as Bounds;
}

function elementsOf(
  ids: Iterable<string>,
  elements: ReadonlyMap<string, CanvasElement>,
): CanvasElement[] {
  return [...ids].flatMap((id) => elements.get(id) ?? []);
}

function isEditable(element: CanvasElement): element is EditableElement {
  return (
    element.type === 'text' ||
    element.type === 'sticky' ||
    element.type === 'code' ||
    isWrittenOn(element)
  );
}

/** The text is only a part of these, so finishing it writes nothing else. */
function isWrittenOn(
  element: CanvasElement,
): element is ShapeElement | ArrowElement | FrameElement {
  return keepsWithoutText(element) || isFrame(element);
}

/** The others go away when their text does. */
function isKeptEmpty(element: CanvasElement): boolean {
  return element.type === 'sticky' || isWrittenOn(element);
}

/** With the size that its text has in this font. */
function measuredAgain(element: CanvasElement, measure: MeasureText): CanvasElement {
  return isSizedByText(element) ? withText(element, typedTextOf(element), measure) : element;
}

function isControl(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('button, a, input, textarea, select, [contenteditable], [role="dialog"]') !==
      null
  );
}
