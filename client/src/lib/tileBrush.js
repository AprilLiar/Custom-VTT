import { useSyncExternalStore } from 'react';

// **Tile brush (decided):** the Map Tiles palette's second way to place tiles,
// beside dragging. Clicking a tile in the palette selects it (again: deselects;
// another: switches). While one is selected, the view under the pointer shows a
// half-transparent ghost of it on the square, and every left-click places one
// there — as many as you like. Closing the palette, changing mode, leaving the
// Scene page or picking up the Borders tool puts it down. Not saved.
let kind = null;
const subs = new Set();
export const setTileBrush = (next) => {
  if (next === kind) return;
  kind = next ?? null;
  for (const fn of subs) fn();
};
export const getTileBrush = () => kind;
export const useTileBrush = () =>
  useSyncExternalStore(
    (fn) => (subs.add(fn), () => subs.delete(fn)),
    () => kind
  );
