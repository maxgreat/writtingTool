import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { BinderItem, Sheet } from "../core/project";
import { canMoveSheet, type SheetTree } from "../core/sheetTree";
import { dropMove, findDrop, type DragItem, type DropMark, type Move, type RowBox } from "./binderModel";
import { useBackLayer } from "./BackStack";
import { tokenPx } from "./dom";

/** Near the top or bottom edge of the scrolling panel, the list scrolls by up to this much per frame. */
const AUTOSCROLL_MAX_PX = 12;

/** A drag under way: what is dragged, and where it would land (null: nowhere, or where it already is). */
export interface BinderDrag<TItem, TMark> {
  item: TItem;
  mark: TMark | null;
}

/** Where a dragged item would land: the move to make, and how the landing place shows. */
export interface Landing<TMove, TMark> {
  move: TMove;
  mark: TMark;
}

export interface BinderDragOptions<TItem, TMove, TMark> {
  /** False while the binder is busy or a title is being typed: no drag starts. */
  enabled: boolean;
  /** The list the dragged rows are in: the panel that scrolls it scrolls near its edges during a drag. */
  container: RefObject<HTMLElement | null>;
  /**
   * Where `item` would land with the pointer at (x, y) in the window, and how
   * that shows; null for nowhere, or where it already is.
   */
  locate(item: TItem, x: number, y: number): Landing<TMove, TMark> | null;
  onDrop(item: TItem, move: TMove): void;
}

interface Session<TItem, TMove> {
  item: TItem;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  started: boolean;
  /** Escape was pressed: nothing lands, but the press still ends the drag. */
  cancelled: boolean;
  move: TMove | null;
  /** The mark on screen, as a string, so an unchanged one doesn't render again. */
  shown: string | null;
  scroller: HTMLElement | null;
  frame: number;
}

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}

/** Reads the rows of the list as laid out now. Rows in folded parts have no height and are left out. */
function measureRows(container: HTMLElement): { origin: DOMRect; rows: RowBox[] } {
  const origin = container.getBoundingClientRect();
  const rows: RowBox[] = [];
  for (const el of container.querySelectorAll<HTMLElement>("[data-drag-row]")) {
    const rect = el.getBoundingClientRect();
    if (rect.height === 0) continue;
    const { dragRow, dragId, dragPart, dragOpen } = el.dataset;
    rows.push({
      type: dragRow as RowBox["type"],
      id: dragId ?? "",
      partId: dragPart || null,
      top: rect.top - origin.top,
      bottom: rect.bottom - origin.top,
      open: dragOpen === "true",
    });
  }
  return { origin, rows };
}

/**
 * Where a chapter or part dragged over the manuscript list `container` lands
 * (see findDrop). Its rows carry `data-drag-row` ("chapter", "part" or
 * "empty"), `data-drag-id`, `data-drag-part` and, on part rows,
 * `data-drag-open`; marks are in its coordinates.
 */
export function manuscriptLanding(
  container: HTMLElement | null,
  binder: BinderItem[],
  item: DragItem,
  x: number,
  y: number,
): Landing<Move, DropMark> | null {
  if (!container) return null;
  const { origin, rows } = measureRows(container);
  // A little room above and below the list still counts, so its first and last gaps are easy to reach.
  const slack = tokenPx("--space-5");
  const inside = x >= origin.left && x <= origin.right && y >= origin.top - slack && y <= origin.bottom + slack;
  if (!inside) return null;
  const found = findDrop(binder, rows, item, y - origin.top);
  const move = found ? dropMove(binder, item, found.drop) : null;
  return found && move ? { move, mark: found.mark } : null;
}

/** A sheet being dragged in the binder, and its type. */
export interface SheetDragItem {
  id: string;
  kind: string;
}

/** Where a dropped sheet goes: inside the sheet `into` (an id), or to the top of its type (null). */
export interface SheetMove {
  into: string | null;
}

/** What shows where a sheet would land: the row of the sheet it goes in, or of its type for the top. */
export type SheetMark = { sheet: string } | { type: string };

/**
 * Where a sheet dragged over the binder's sheets (in `container`) lands.
 * Sheets have no order of their own, so there is no line between rows: a
 * sheet goes into the sheet whose row (or empty group's note) is under the
 * pointer, which carries its id as `data-sheet-drop`, or to the top of its
 * type over its type's row, which carries the type's folder as
 * `data-sheet-type`. Only a drop that changes something counts
 * (canMoveSheet): never into another type, itself, a sheet inside it, a
 * sheet whose name another shares, or where it already is. Nor does a row
 * scrolled out of the panel: with the pointer past the panel's edge (over
 * the bar above or below it), the sheet lands nowhere.
 */
export function sheetLanding(
  container: HTMLElement | null,
  sheets: Sheet[],
  tree: SheetTree,
  item: SheetDragItem,
  x: number,
  y: number,
): Landing<SheetMove, SheetMark> | null {
  if (!container) return null;
  // Rows scrolled out of the panel, under its top or bottom edge, are not drop places.
  const view = scrollParent(container)?.getBoundingClientRect();
  if (view && (x < view.left || x > view.right || y < view.top || y >= view.bottom)) return null;
  for (const el of container.querySelectorAll<HTMLElement>("[data-sheet-drop], [data-sheet-type]")) {
    const rect = el.getBoundingClientRect();
    // Rows in folded lists have no height.
    if (rect.height === 0 || x < rect.left || x > rect.right || y < rect.top || y >= rect.bottom) continue;
    const { sheetDrop, sheetType } = el.dataset;
    if (sheetType !== undefined) {
      if (sheetType !== item.kind || !canMoveSheet(sheets, tree, item.id, null)) return null;
      return { move: { into: null }, mark: { type: sheetType } };
    }
    if (sheetDrop === undefined || !canMoveSheet(sheets, tree, item.id, sheetDrop)) return null;
    return { move: { into: sheetDrop }, mark: { sheet: sheetDrop } };
  }
  return null;
}

/**
 * Drag in the binder with a mouse or pen: chapters and parts to reorder
 * them (with manuscriptLanding), sheets to put one inside another (with
 * sheetLanding). A drag starts once the pointer has moved a few pixels with
 * the button held, so a click stays a click; Escape or Android's Back
 * cancels it, and the click that ends a drag is swallowed. Touch has no
 * drag: a chapter's or part's menu (Move up, Move down, Move to) and a
 * sheet's form (Part of) do it.
 */
export function useBinderDrag<TItem, TMove, TMark>(options: BinderDragOptions<TItem, TMove, TMark>) {
  const [drag, setDrag] = useState<BinderDrag<TItem, TMark> | null>(null);
  const latest = useRef(options);
  latest.current = options;
  const stop = useRef<(() => void) | null>(null);
  /** Cancels the drag under way, as Escape does. */
  const cancelDrag = useRef<(() => void) | null>(null);

  useEffect(() => () => stop.current?.(), []);

  // Android's Back (a tablet's pen can drag) cancels a drag as Escape does.
  useBackLayer(drag !== null, () => cancelDrag.current?.());

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>, item: TItem) => {
    if (event.button !== 0 || event.pointerType === "touch" || !latest.current.enabled || stop.current) return;
    if ((event.target as Element).closest("[data-no-drag]")) return;

    const s: Session<TItem, TMove> = {
      item,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      started: false,
      cancelled: false,
      move: null,
      shown: null,
      scroller: null,
      frame: 0,
    };

    /** Works out where the item would land with the pointer where it is now. */
    const update = () => {
      const found = latest.current.locate(s.item, s.x, s.y);
      s.move = found?.move ?? null;
      const mark = found?.mark ?? null;
      const shown = JSON.stringify(mark);
      if (shown === s.shown) return;
      s.shown = shown;
      setDrag({ item: s.item, mark });
    };

    const tick = () => {
      s.frame = 0;
      const scroller = s.scroller;
      if (!s.started || s.cancelled || !scroller) return;
      const box = scroller.getBoundingClientRect();
      const zone = tokenPx("--size-control");
      const depth = s.y < box.top + zone ? s.y - (box.top + zone) : s.y > box.bottom - zone ? s.y - (box.bottom - zone) : 0;
      if (depth === 0) return;
      const step = Math.sign(depth) * Math.ceil(Math.min(1, Math.abs(depth) / zone) * AUTOSCROLL_MAX_PX);
      const before = scroller.scrollTop;
      scroller.scrollTop += step;
      if (scroller.scrollTop === before) return;
      update();
      s.frame = requestAnimationFrame(tick);
    };

    const swallowClick = (click: MouseEvent) => {
      click.preventDefault();
      click.stopPropagation();
    };

    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== s.pointerId || s.cancelled) return;
      s.x = move.clientX;
      s.y = move.clientY;
      if (!s.started) {
        if (Math.hypot(s.x - s.startX, s.y - s.startY) < tokenPx("--size-drag-threshold")) return;
        s.started = true;
        s.scroller = scrollParent(latest.current.container.current);
        window.addEventListener("click", swallowClick, true);
      }
      move.preventDefault();
      update();
      if (!s.frame) s.frame = requestAnimationFrame(tick);
    };

    const finish = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onCancel);
      if (s.frame) cancelAnimationFrame(s.frame);
      s.frame = 0;
      // The click that follows this release (if any) comes before the timer.
      if (s.started) setTimeout(() => window.removeEventListener("click", swallowClick, true), 0);
      stop.current = null;
      cancelDrag.current = null;
      setDrag(null);
    };

    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== s.pointerId) return;
      finish();
      if (s.started && !s.cancelled && s.move) latest.current.onDrop(s.item, s.move);
    };

    const onCancel = () => {
      s.cancelled = true;
      finish();
    };

    /** Escape, or a phone's Back: nothing lands, but the press still ends the drag. */
    const cancel = () => {
      s.cancelled = true;
      s.move = null;
      if (s.frame) cancelAnimationFrame(s.frame);
      s.frame = 0;
      setDrag(null);
    };

    const onKey = (key: KeyboardEvent) => {
      if (key.key !== "Escape" || !s.started || s.cancelled) return;
      // Handled here, so the phone layout or focus mode doesn't also react.
      key.preventDefault();
      key.stopPropagation();
      cancel();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onCancel);
    stop.current = finish;
    cancelDrag.current = cancel;
  }, []);

  return { drag, onPointerDown };
}
