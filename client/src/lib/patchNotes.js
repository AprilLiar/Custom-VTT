// **The current patch (decided):** shown at the top of the role screen so
// everyone sees what changed from the get-go. Bump `version` (and both
// package.json versions — a test checks they match) and rewrite `note` as ONE
// sentence on every push to main.
export const PATCH = {
  version: '0.3.11',
  note: "Boards with many Map Tiles no longer lag (zooming, panning and updates skip redrawing the tiles), the GM can switch the book's World of Cardboard rule off in Settings, and toggling a setting no longer jumps you to the Scene tab.",
};
