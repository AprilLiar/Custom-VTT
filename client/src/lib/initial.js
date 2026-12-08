// A name's first visible character, for the letter shown where a picture
// would be. `name.slice(0, 1)` cuts an emoji (two UTF-16 units, more for ⚔️,
// flags or skin tones) in half and shows "�" — names may use any copyable text
// emoji (decided), so this takes the first whole grapheme instead.
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

export function initialOf(name, fallback = '?') {
  const s = String(name ?? '').trim();
  if (!s) return fallback;
  const first = segmenter ? segmenter.segment(s)[Symbol.iterator]().next().value?.segment : Array.from(s)[0];
  return (first ?? fallback).toUpperCase();
}
