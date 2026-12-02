// **The current patch (decided):** shown at the top of the role screen so
// everyone sees what changed from the get-go. Bump `version` (and both
// package.json versions — a test checks they match) and rewrite `note` as ONE
// sentence on every push to main.
export const PATCH = {
  version: '0.3.13',
  note: "A fighter who goes Dizzy can no longer act until the turn ends, as the book says: queued Actions are dropped, new and Reactive ones refused, and the Stance stays lost until their next turn.",
};
