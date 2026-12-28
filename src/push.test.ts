import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from './data/store';
import { morningPlan } from './push';

const S = () => useStore.getState();
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-28T09:00:00')); S().resetAll(); S().loadProgram(); });
afterEach(() => vi.useRealTimers());

describe('morning reminder plan', () => {
  it("knows each day's workout, including a moved one", () => {
    S().setOverride('2026-12-30', S().templates.find(t => t.name === 'Lower')!.id);
    const p = morningPlan(S(), '2026-12-28', 'Europe/London');
    expect(p.gym['2026-12-28']).toBe('Upper');
    expect(p.gym['2026-12-30']).toBe('Lower');
    expect(p.gym['2027-01-03']).toBe('');
    expect(p.done).toBeUndefined();
  });
  it('goes quiet when you are ill, and once the weigh-in is done or marked missed', () => {
    S().addLifeEvent({ type: 'ill', from: '2026-12-29', to: '2026-12-30' });
    S().setCheckIn('2026-12-28', { bodyweight: 81 });
    const p = morningPlan(S(), '2026-12-28', 'Europe/London');
    expect(p.quiet).toEqual(['2026-12-29', '2026-12-30']);
    expect(p.done).toBe('2026-12-28');
  });
});
