// Initials of names that may hold any copyable text emoji (client/src/lib/initial.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialOf } from '../../client/src/lib/initial.js';

test('a name’s initial is its first whole visible character, never half an emoji', () => {
  assert.equal(initialOf('ryu'), 'R');
  assert.equal(initialOf('🔥 Ken'), '🔥');
  assert.equal(initialOf('⚔️ Blade'), '⚔️');
  assert.equal(initialOf('👍🏽 Okay'), '👍🏽');
  assert.equal(initialOf('🇯🇵 Team'), '🇯🇵');
  assert.equal(initialOf('  ★ Star'), '★');
  assert.equal(initialOf(''), '?');
  assert.equal(initialOf(null), '?');
});
