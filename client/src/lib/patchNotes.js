// **The current patch (decided):** shown at the top of the role screen so
// everyone sees what changed from the get-go. Bump `version` (and both
// package.json versions — a test checks they match) and rewrite `note` as ONE
// sentence on every push to main.
export const PATCH = {
  version: '0.3.21',
  note: "Movement phases no longer wait on idle or stuck movers, one Reactive Action per active Action, and layout fixes from the full sweep.",
};
