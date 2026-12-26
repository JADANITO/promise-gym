/**
 * One-off full body sessions (Jaden, 26 Dec 2026): two days that stand in for the workouts missed over Christmas.
 * Deliberately outside the store: nothing here is logged, scored, or used for progression. Each shows only on its date.
 */
export interface OneOffExercise {
  /** Name as it is in the exercise library, so the last weight used can be looked up. */
  name: string;
  sets: number;
  reps: string;
  rest: string;
  /** What to do when the gym has no machine for it. */
  swap?: string;
}
export interface OneOff { title: string; tip: string; exercises: OneOffExercise[] }

export const ONE_OFFS: Record<string, OneOff> = {
  '2026-12-26': {
    title: 'Full body A',
    tip: 'Warm up for 5 minutes, then do 2 lighter sets of the first two exercises. Stop each set with 1–2 good reps left, so your legs are fresh enough for tomorrow.',
    exercises: [
      { name: 'Leg Press', sets: 3, reps: '8–10', rest: '2–3 min', swap: 'Goblet squat' },
      { name: 'Incline DB Press', sets: 3, reps: '8–10', rest: '2 min', swap: 'Press-ups, feet raised' },
      { name: 'Neutral-Grip Lat Pulldown', sets: 3, reps: '8–10', rest: '2 min', swap: 'One-arm dumbbell row' },
      { name: 'Seated Leg Curl', sets: 2, reps: '10–12', rest: '90 sec', swap: 'Glute bridge, one leg at a time' },
      { name: 'Seated DB Lateral Raise', sets: 2, reps: '12–15', rest: '60 sec' },
      { name: 'Cable Triceps Pushdown', sets: 2, reps: '10–12', rest: '60 sec', swap: 'Overhead dumbbell extension' },
      { name: 'Cable Crunch', sets: 2, reps: '10–15', rest: '60 sec', swap: 'Lying leg raise' },
    ],
  },
  '2026-12-27': {
    title: 'Full body B',
    tip: 'Warm up for 5 minutes, then do 2 lighter sets of the first two exercises. Stop each set with 1–2 good reps left. If your legs are very sore, do 2 lighter sets of the leg exercises.',
    exercises: [
      { name: 'DB RDL', sets: 3, reps: '8–10', rest: '2 min' },
      { name: 'Chest-Supported Machine Row', sets: 3, reps: '8–10', rest: '2 min', swap: 'Dumbbell row lying on an incline bench' },
      { name: 'Machine Shoulder Press', sets: 3, reps: '8–10', rest: '2 min', swap: 'Seated dumbbell press' },
      { name: 'Leg Extension', sets: 2, reps: '10–12', rest: '90 sec', swap: 'Reverse lunge' },
      { name: 'Pec Deck', sets: 2, reps: '10–12', rest: '90 sec', swap: 'Dumbbell fly' },
      { name: 'Incline DB Curl', sets: 2, reps: '12–15', rest: '60 sec' },
      { name: 'Smith Machine Standing Calf Raise', sets: 2, reps: '10–15', rest: '60 sec', swap: 'Calf raise holding dumbbells' },
    ],
  },
};
