import type { LoadKind, LoggedExercise, LoggedSet, ProgressionBasis, TemplateExercise, Technique, WorkoutSession } from '../types';

/**
 * Double progression, per exercise.
 *
 * The current state is never stored directly: it is rebuilt by replaying every
 * non-deload session in order. That way editing or deleting a past session,
 * or logging two sessions in one day, always yields the correct state.
 */

export interface ProgressState {
  weight: number;
  target: number;
  increaseDue: boolean;
  failedCount: number;
  flagged: boolean;
  sessions: number;
  lastIncreaseAt?: number;
  last?: {
    at: number;
    weight: number;
    target: number;
    achieved: number;
    reps: number[];
    repMin: number;
    repMax: number;
  };
}

export type Outcome = 'increase' | 'progressed' | 'repeat' | 'failed' | 'none';

export function workingSets(sets: LoggedSet[]): LoggedSet[] {
  return sets.filter(s => !s.warmup && s.completed);
}

/** The single rep number a session is judged on. Null when no working set was completed. */
export function achievedReps(sets: LoggedSet[], basis: ProgressionBasis): number | null {
  const ws = workingSets(sets);
  if (ws.length === 0) return null;
  const reps = ws.map(s => s.reps);
  if (basis === 'first') return reps[0];
  if (basis === 'average') return Math.floor(reps.reduce((a, b) => a + b, 0) / reps.length);
  return Math.min(...reps);
}

export function initialState(startWeight: number, repMin: number): ProgressState {
  return { weight: startWeight, target: repMin, increaseDue: false, failedCount: 0, flagged: false, sessions: 0 };
}

export const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

/** Classify one performance against the rules in the brief (section 5.1). */
export function evaluate(target: number, achieved: number, repMin: number, repMax: number): Outcome {
  if (achieved >= repMax) return 'increase';
  if (achieved >= target) return 'progressed';
  if (achieved >= repMin) return 'repeat';
  return 'failed';
}

export function applySession(
  prev: ProgressState,
  le: LoggedExercise,
  at: number,
  basis: ProgressionBasis,
): { state: ProgressState; outcome: Outcome } {
  if (le.skipped || !le.countsForProgression) return { state: prev, outcome: 'none' };
  // Myo-rep match sets 2+ only copy set 1, so set 1 is the performance.
  const achieved = achievedReps(le.sets, le.technique === 'myo-match' ? 'first' : basis);
  if (achieved === null) return { state: prev, outcome: 'none' };

  const { repMin, repMax } = le;
  const target = clamp(le.targetReps, repMin, repMax);
  const weight = le.workingWeight;
  const outcome = evaluate(target, achieved, repMin, repMax);
  // On an assisted machine, less assistance is the step up.
  const weightWentUp = prev.sessions > 0 && (le.kind === 'assisted' ? weight < prev.weight : weight > prev.weight);

  const next: ProgressState = {
    weight,
    target,
    increaseDue: false,
    failedCount: 0,
    flagged: false,
    sessions: prev.sessions + 1,
    lastIncreaseAt: weightWentUp ? at : prev.lastIncreaseAt,
    last: {
      at,
      weight,
      target,
      achieved,
      reps: workingSets(le.sets).map(s => s.reps),
      repMin,
      repMax,
    },
  };

  switch (outcome) {
    case 'increase':
      next.target = repMax;
      next.increaseDue = true;
      break;
    case 'progressed':
      // During the return-to-training ramp, muscle memory lets you climb two reps at a time.
      next.target = Math.min(achieved + (le.ramp ? 2 : 1), repMax);
      break;
    case 'repeat':
      next.target = target;
      break;
    case 'failed':
      next.target = target;
      next.failedCount = prev.failedCount + 1;
      next.flagged = next.failedCount >= 2;
      break;
  }
  return { state: next, outcome };
}

/** Replay history to get the current state of one exercise. */
export function computeProgress(
  exerciseId: string,
  sessions: WorkoutSession[],
  basis: ProgressionBasis,
  startWeight: number,
  repMin: number,
): ProgressState {
  let state = initialState(startWeight, repMin);
  const ordered = sessions.filter(s => !s.deload).sort((a, b) => a.startedAt - b.startedAt);
  for (const s of ordered) {
    for (const le of s.exercises) {
      if (le.exerciseId !== exerciseId) continue;
      state = applySession(state, le, s.startedAt, basis).state;
    }
  }
  return state;
}

export interface ExercisePlan {
  weight: number;
  target: number;
  increaseDue: boolean;
  flagged: boolean;
  reason: string;
}

export type WeightFormatter = (kg: number) => string;
const defaultFmt: WeightFormatter = kg => `${+kg.toFixed(2)}kg`;

/** What to show for an exercise when a workout starts. */
export function planExercise(
  state: ProgressState,
  te: Pick<TemplateExercise, 'repMin' | 'repMax' | 'startWeight'>,
  opts: { holdTargets?: boolean; fmt?: WeightFormatter; kind?: LoadKind } = {},
): ExercisePlan {
  const fmt = opts.fmt ?? defaultFmt;
  const { repMin, repMax } = te;
  const last = state.last;

  if (!last) {
    return {
      weight: te.startWeight,
      target: repMin,
      increaseDue: false,
      flagged: false,
      reason: `First session — start at the bottom of the range (${repMin} reps).`,
    };
  }

  if (last.repMin !== repMin || last.repMax !== repMax) {
    return {
      weight: state.weight,
      target: repMin,
      increaseDue: false,
      flagged: false,
      reason: `Rep range changed to ${repMin}–${repMax} — target reset to ${repMin} at ${fmt(state.weight)}.`,
    };
  }

  if (opts.holdTargets) {
    return {
      weight: last.weight,
      target: last.target,
      increaseDue: false,
      flagged: state.flagged,
      reason: `Back after a break — repeating last session's target of ${last.target} at ${fmt(last.weight)}.`,
    };
  }

  if (state.increaseDue) {
    return {
      weight: state.weight,
      target: repMax,
      increaseDue: true,
      flagged: false,
      reason: `You hit ${last.achieved} reps at ${fmt(last.weight)} — the top of your range. ${opts.kind === 'assisted' ? 'Drop the assistance today.' : opts.kind === 'bodyweight' ? 'Add weight with the belt today.' : 'Increase the weight today.'}`,
    };
  }

  let reason: string;
  if (state.failedCount > 0) {
    reason = `Last session you hit ${last.achieved} at ${fmt(last.weight)}, below your ${repMin}-rep minimum. Same weight, target ${state.target}.`;
    if (state.flagged) reason += ` That's ${state.failedCount} sessions in a row — check the coach's advice.`;
  } else if (last.achieved < last.target) {
    reason = `Last session you hit ${last.achieved} of ${last.target} at ${fmt(last.weight)} — same target again today.`;
  } else {
    reason = `Last session you hit ${last.achieved} reps at ${fmt(last.weight)} → today's target is ${state.target}.`;
  }
  return { weight: state.weight, target: state.target, increaseDue: false, flagged: state.flagged, reason };
}

/** Target after the user enters a weight for an exercise that was due an increase. */
export function targetAfterIncrease(newWeight: number, oldWeight: number, repMin: number, repMax: number, kind: LoadKind = 'weighted'): number {
  const harder = kind === 'assisted' ? newWeight < oldWeight : newWeight > oldWeight;
  return harder ? repMin : repMax;
}

/**
 * Typical reps lost from set 1 to each later set when training close to failure, learned from the
 * last few sessions (index 0 is always 0). Defaults to one rep per set until there is history.
 */
export function learnDrops(history: LoggedExercise[], sets: number): number[] {
  const recent = history
    .map(le => workingSets(le.sets).map(s => s.reps))
    .filter(r => r.length >= 2)
    .slice(-3);
  return Array.from({ length: sets }, (_, k) => {
    if (k === 0) return 0;
    const diffs = recent.filter(r => r.length > k).map(r => r[0] - r[k]);
    if (!diffs.length) return k;
    const avg = diffs.reduce((a, b) => a + b, 0) / diffs.length;
    return clamp(Math.round(avg), 0, 5);
  });
}

/**
 * Per-set rep targets: set 1 is the progression target; later sets expect the usual drop-off. Every set is taken
 * to failure, so a target never goes up from one set to the next and never drops by more than 2 (Jaden, 14 Dec 2026).
 */
export function setTargets(first: number, drops: number[], sets: number, technique: Technique = 'straight'): number[] {
  const out: number[] = [];
  for (let k = 0; k < sets; k++) {
    if (technique === 'myo-match' || k === 0) { out.push(first); continue; }
    out.push(nextSetTarget(out[k - 1], (drops[k] ?? k) - (drops[k - 1] ?? k - 1)));
  }
  return out;
}

/** The next set's target from the previous set (its reps if done, else its target): down by the usual step, 0–2. */
export function nextSetTarget(prev: number, step: number): number {
  return Math.max(1, prev - clamp(Math.round(step), 0, 2));
}

/** Epley estimated one-rep max. */
export const e1rm = (weight: number, reps: number) => (reps <= 0 ? 0 : weight * (1 + reps / 30));
