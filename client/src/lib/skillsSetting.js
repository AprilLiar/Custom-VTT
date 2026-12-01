import { useSyncExternalStore } from 'react';
import { getTableSettings } from './api.js';
import { socket } from '../socket.js';

// **Skills on or off for the whole table (GM setting, decided).** Some
// campaigns use no Skills: off hides them everywhere — the builder's Skills
// step, the sheet, the Stance Contest bonus step, Skill warnings, the Homebrew
// Skill field. The data stays stored. One shared store: fetched once, kept
// current by `table_settings:updated`; on until known.
// The whole table-settings object is kept here, so other table-wide rules
// read the same store (World of Cardboard: `useWorldOfCardboard`).
let settings = {};
const subs = new Set();
const set = (next) => {
  settings = next ?? {};
  subs.forEach((fn) => fn());
};
let started = false;
function start() {
  if (started) return;
  started = true;
  getTableSettings()
    .then(set)
    .catch(() => {});
  socket.on('table_settings:updated', set);
}
const subscribe = (fn) => {
  start();
  subs.add(fn);
  return () => subs.delete(fn);
};
export const useSkillsEnabled = () => useSyncExternalStore(subscribe, () => settings.skillsEnabled !== false, () => true);
// **World of Cardboard (optional rule, book p.58 — GM setting, on by default).**
export const useWorldOfCardboard = () => useSyncExternalStore(subscribe, () => settings.worldOfCardboard !== false, () => true);
// The free Skill's warning and any other Skill-only line, left out when Skills are off.
export const isSkillWarning = (w) => /\bSkill/.test(w);
