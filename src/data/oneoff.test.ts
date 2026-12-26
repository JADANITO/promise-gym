import { describe, expect, it } from 'vitest';
import { slug } from './library';
import { ONE_OFFS } from './oneoff';
import { PROGRAM_EXERCISE_NAMES } from './program';

describe('one-off sessions', () => {
  it('only uses exercises from the program, so last weights can be found', () => {
    const known = new Set(PROGRAM_EXERCISE_NAMES.map(slug));
    for (const o of Object.values(ONE_OFFS)) for (const e of o.exercises) expect(known.has(slug(e.name)), e.name).toBe(true);
  });
  it('covers 26 and 27 December only', () => {
    expect(Object.keys(ONE_OFFS)).toEqual(['2026-12-26', '2026-12-27']);
  });
});
