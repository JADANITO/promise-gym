import { useState } from 'react';
import { useStore } from '../data/store';
import { slug } from '../data/library';
import { ONE_OFFS } from '../data/oneoff';
import { fmtDate, ymd } from '../engine/dates';
import { fmtLoad } from '../format';
import type { WorkoutSession } from '../types';

const KEY = 'promise-oneoff';

/** Ticks only mark your place. They live outside the store, so they never reach your history or progression. */
function readTicks(date: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return v.date === date && Array.isArray(v.ticks) ? v.ticks : [];
  } catch { return []; }
}

/** Heaviest completed working set from the last time this exercise was logged. */
export function lastWeight(sessions: WorkoutSession[], exerciseId: string): number | null {
  const past = [...sessions].filter(s => !s.deload).sort((a, b) => b.startedAt - a.startedAt);
  for (const s of past) {
    const w = s.exercises.filter(e => e.exerciseId === exerciseId && !e.skipped)
      .flatMap(e => e.sets).filter(x => x.completed && !x.warmup).map(x => x.weight);
    if (w.length) return Math.max(...w);
  }
  return null;
}

export function OneOffCard({ go }: { go: (r: string) => void }) {
  const o = ONE_OFFS[ymd()];
  if (!o) return null;
  return (
    <div className="card accent stack">
      <p className="small muted bold">TODAY · ONE-OFF</p>
      <h2 className="bold" style={{ fontSize: 24 }}>{o.title}</h2>
      <p className="small muted">{o.exercises.length} exercises, about an hour. Nothing is tracked and your normal workouts stay as they are.</p>
      <button className="btn primary big block" onClick={() => go('oneoff')}>Open the session</button>
    </div>
  );
}

export function OneOffScreen({ go }: { go: (r: string) => void }) {
  const [date] = useState(() => ymd());
  const o = ONE_OFFS[date];
  const sessions = useStore(s => s.sessions);
  const units = useStore(s => s.settings.units);
  const templates = useStore(s => s.templates);
  const [ticks, setTicks] = useState<string[]>(() => readTicks(date));
  if (!o) return (
    <div className="stack">
      <h1 className="page-title">No one-off today</h1>
      <button className="btn block" onClick={() => go('home')}>Back to Home</button>
    </div>
  );
  const toggle = (id: string) => setTicks(was => {
    const next = was.includes(id) ? was.filter(x => x !== id) : [...was, id];
    try { localStorage.setItem(KEY, JSON.stringify({ date, ticks: next })); } catch { /* ticks just won't survive a reload */ }
    return next;
  });
  const total = o.exercises.reduce((n, e) => n + e.sets, 0);
  return (
    <div className="stack">
      <div className="row"><button className="btn sm" onClick={() => go('home')}>‹ Home</button></div>
      <div>
        <h1 className="page-title" style={{ margin: 0 }}>{o.title}</h1>
        <span className="muted small bold">{fmtDate(date, { weekday: 'long', day: 'numeric', month: 'long' })} · not tracked</span>
      </div>
      <div className="card tight"><p className="small">{o.tip}</p></div>
      {o.exercises.map(e => {
        const exId = slug(e.name);
        const te = templates.flatMap(t => t.exercises).find(x => x.exerciseId === exId);
        const kg = lastWeight(sessions, exId);
        return (
          <div key={e.name} className="card tight stack" style={{ gap: 8 }}>
            <div>
              <div className="ex-name">{e.name}</div>
              <div className="small bold">{e.sets} sets × {e.reps} reps · rest {e.rest}</div>
              {kg != null && kg > 0 && <div className="small muted">Last time: {fmtLoad(kg, 'weighted', units)}{te?.loading === 'per-side' ? ' per side' : ''}</div>}
              {e.swap && <div className="small muted">No machine or bench? {e.swap}</div>}
            </div>
            <div className="row">
              {Array.from({ length: e.sets }, (_, i) => {
                const id = `${exId}-${i}`, on = ticks.includes(id);
                return <button key={id} className={`check ${on ? 'on' : ''}`} aria-pressed={on} aria-label={`${e.name}, set ${i + 1}`} onClick={() => toggle(id)}>{on ? '✓' : i + 1}</button>;
              })}
            </div>
          </div>
        );
      })}
      {ticks.length >= total && <div className="card accent"><p className="bold">All done. Go and eat.</p></div>}
      <button className="btn block" onClick={() => go('home')}>Finish</button>
    </div>
  );
}
