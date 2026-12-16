// **The current patch (decided):** shown at the top of the role screen so
// everyone sees what changed from the get-go. Bump `version` (and both
// package.json versions — a test checks they match) and rewrite `note` as ONE
// sentence on every push to main.
export const PATCH = {
  version: '0.3.19',
  note: "Fights resolve much faster (Actions, turn starts and ends take a fraction of the database trips), and the red range squares now move with the token as it moves.",
};
