import { useState } from 'react';
import { socket } from '../socket.js';
import { REWARD_TYPES, REWARD_LABELS, REWARD_COLORS } from '../lib/counterDisplay.js';
import { useCounterGates } from '../lib/useCounterGates.js';
import CounterPips from './CounterPips.jsx';
import GateEditor from './GateEditor.jsx';

const MIN_TARGET = 2;
const MAX_TARGET = 20;

// Doubles as the reward "tag" and its own editing control — colored when a
// reward is set, neutral dashed-looking when not. Purely cosmetic, no
// mechanical effect; character-owned counters only (every counter on this
// tab already is one).
function RewardSelect({ counter }) {
  return (
    <select
      value={counter.reward_type ?? ''}
      onChange={(e) =>
        socket.emit('counter:set_reward', { counterId: counter.id, rewardType: e.target.value || null })
      }
      title="Reward (tracking only — no mechanical effect)"
      className={`shrink-0 rounded-full border-none px-2 py-0.5 text-xs font-semibold uppercase outline-none ${
        counter.reward_type ? REWARD_COLORS[counter.reward_type] : 'bg-zinc-800 text-zinc-500'
      }`}
    >
      <option value="">No Reward</option>
      {REWARD_TYPES.map((r) => (
        <option key={r} value={r}>
          {REWARD_LABELS[r]}
        </option>
      ))}
    </select>
  );
}

function CounterRow({ counter, gates }) {
  // The GM clicks a pip to put a Gate on it or edit the one there; `editing`
  // is the pip they clicked plus whatever Gate was already on it.
  const [editing, setEditing] = useState(null);
  return (
    <div className="min-w-0 panel-cut-lg border border-zinc-800 bg-zinc-900 p-3">
      {/* Mobile readiness (Change 002) §8.3: flex-wrap lets this row break
          onto multiple lines on a phone instead of squeezing the reward
          tag, pip count and delete button into an unreadable single line —
          desktop stays single-line since everything fits. (A "Show in
          Combat" checkbox sat here too; its only effect was on the Combat
          Arena, which the pivot removed.) */}
      {/* A phone (sweep Q17): the reward drops to its own line under the
          name, so the count, Delete and the − / + row fit on screen. */}
      <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
        <span className="min-w-0 flex-1 truncate font-bold text-zinc-100 sm:flex-none" title={counter.name}>{counter.name}</span>
        <div className="order-last w-full sm:order-none sm:w-auto">
          <RewardSelect counter={counter} />
        </div>
        <span className="font-mono text-xs text-zinc-500">
          {counter.current_pips}/{counter.target_pips}
        </span>
        <button
          onClick={() => socket.emit('counter:delete', { counterId: counter.id })}
          title="Delete"
          className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center panel-cut-sm text-zinc-600 hover:bg-red-900/40 hover:text-red-400 md:h-8 md:w-8"
        >
          ✕
        </button>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button
          onClick={() => socket.emit('counter:adjust', { counterId: counter.id, delta: -1 })}
          disabled={counter.current_pips <= 0}
          className="h-11 w-11 shrink-0 panel-cut-sm border border-zinc-700 text-lg text-red-400 hover:bg-zinc-800 disabled:opacity-30 md:h-8 md:w-8"
        >
          −
        </button>
        <CounterPips
          counter={counter}
          gates={gates}
          onEditGate={(pipIndex, gate) => setEditing({ pipIndex, gate })}
        />
        <button
          onClick={() => socket.emit('counter:adjust', { counterId: counter.id, delta: 1 })}
          disabled={counter.current_pips >= counter.target_pips}
          className="h-11 w-11 shrink-0 panel-cut-sm border border-zinc-700 text-lg text-green-400 hover:bg-zinc-800 disabled:opacity-30 md:h-8 md:w-8"
        >
          +
        </button>
      </div>
      {editing && (
        <GateEditor
          counter={counter}
          pipIndex={editing.pipIndex}
          gate={editing.gate}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

// Tab 5: the character's own counters — simple persistent clocks, no
// automation. Anyone controlling the character can create/adjust them.
export default function CountersTab({ data }) {
  const { character, counters } = data;
  const gatesByCounter = useCounterGates();
  const [name, setName] = useState('');
  const [target, setTarget] = useState(6);
  const [reward, setReward] = useState('');

  const add = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    socket.emit('counter:create', {
      characterId: character.id,
      name: name.trim(),
      targetPips: target,
      rewardType: reward || null,
    });
    setName('');
    setTarget(6);
    setReward('');
  };

  return (
    // Desktop (decided): the counters are cards in as many columns as fit
    // (each at least 22rem); the New Counter form is the last card, dashed.
    <div className="grid items-start gap-3 md:grid-cols-[repeat(auto-fill,minmax(22rem,1fr))]">
      {counters.length === 0 ? (
        <p className="text-sm text-zinc-600 md:col-span-full">No counters yet.</p>
      ) : (
        counters.map((counter) => (
          <CounterRow key={counter.id} counter={counter} gates={gatesByCounter.get(counter.id)} />
        ))
      )}

      <form onSubmit={add} className="flex flex-wrap items-center gap-2 panel-cut-lg border border-dashed border-zinc-700 bg-zinc-900/60 p-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Counter name"
          className="min-w-0 flex-1 basis-40 panel-cut-sm md:basis-full border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-sm text-zinc-100 outline-none focus:border-brand-500"
        />
        <label className="flex items-center gap-1.5 text-xs text-zinc-500">
          Target
          <input
            type="number"
            min={MIN_TARGET}
            max={MAX_TARGET}
            value={target}
            onChange={(e) =>
              setTarget(Math.max(MIN_TARGET, Math.min(MAX_TARGET, Number(e.target.value) || MIN_TARGET)))
            }
            className="w-16 panel-cut-sm border border-zinc-700 bg-zinc-800 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-brand-500"
          />
        </label>
        <select
          value={reward}
          onChange={(e) => setReward(e.target.value)}
          title="Reward (tracking only — no mechanical effect)"
          className="panel-cut-sm border border-zinc-700 bg-zinc-800 px-2 py-1.5 text-sm text-zinc-300 outline-none focus:border-brand-500"
        >
          <option value="">No Reward</option>
          {REWARD_TYPES.map((r) => (
            <option key={r} value={r}>
              Reward: {REWARD_LABELS[r]}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={!name.trim()}
          className="min-h-11 panel-cut-sm bg-brand-600 px-3 py-1.5 text-sm font-semibold hover:bg-brand-500 disabled:opacity-40 md:min-h-0"
        >
          + New Counter
        </button>
      </form>
    </div>
  );
}
