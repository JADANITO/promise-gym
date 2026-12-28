/** When the next morning reminder is due, and what it says. Pure, so it can be tested. */
export interface Morning {
  /** HH:MM on the phone's own clock. */
  time: string;
  tz: string;
  /** Workout name for each date the phone knows about ('' = rest day). */
  gym: Record<string, string>;
  /** Dates with no reminder: ill or away. */
  quiet: string[];
  /** The last date whose weigh-in is already done. */
  done?: string;
}

/** Date and minutes past midnight in a time zone. */
export function localParts(ms: number, tz: string): { date: string; min: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(ms).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}

const minutes = (hhmm: string) => +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5);

/** The next moment after `now` when the clock there reads `time`. Steps by the clock, so summer time can't shift it. */
export function nextAt(now: number, time: string, tz: string): number {
  const want = minutes(time);
  let t = Math.floor(now / 60_000) * 60_000 + 60_000;
  for (let i = 0; i < 6; i++) {
    const diff = (want - localParts(t, tz).min + 1440) % 1440;
    if (diff === 0) return t;
    // Stop two hours short of a long jump, then step again: the clocks may have changed on the way.
    t += (diff > 180 ? diff - 120 : diff) * 60_000;
  }
  return t;
}

export function morningMessage(m: Morning, date: string): { title: string; body: string } | null {
  if (m.done === date || m.quiet.includes(date)) return null;
  const g = m.gym[date];
  const gym = g ? ` Gym today: ${g}.` : g === '' ? ' Rest day from the gym.' : '';
  return { title: 'Good morning: weigh in', body: `Then add yesterday's calories.${gym} Rebuild Week has the rest of your day.` };
}
