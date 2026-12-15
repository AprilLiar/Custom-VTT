// **The current patch (decided):** shown at the top of the role screen so
// everyone sees what changed from the get-go. Bump `version` (and both
// package.json versions — a test checks they match) and rewrite `note` as ONE
// sentence on every push to main.
export const PATCH = {
  version: '0.3.17',
  note: "Character pictures fixed: the sheet always shows the portrait, a changed picture replaces the old one everywhere, and the newest combat token choice is the one used on the map.",
};
