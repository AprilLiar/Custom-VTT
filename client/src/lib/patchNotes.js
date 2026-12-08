// **The current patch (decided):** shown at the top of the role screen so
// everyone sees what changed from the get-go. Bump `version` (and both
// package.json versions — a test checks they match) and rewrite `note` as ONE
// sentence on every push to main.
export const PATCH = {
  version: '0.3.16',
  note: "A Scene can now use one song for Scene and Combat (a toggle in the Scene editor): switching modes keeps it playing without a break.",
};
