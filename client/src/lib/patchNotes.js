// **The current patch (decided):** shown at the top of the role screen so
// everyone sees what changed from the get-go. Bump `version` (and both
// package.json versions — a test checks they match) and rewrite `note` as ONE
// sentence on every push to main.
export const PATCH = {
  version: '0.3.10',
  note: "Click a tile in the Map Tiles list to select it, then click squares to place as many as you like (dragging still works; click it again, close the list or press Esc to deselect).",
};
