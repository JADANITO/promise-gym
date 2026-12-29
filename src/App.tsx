import { dayPart } from './data/quotes';
import { useCallback, useEffect, useState } from 'react';
import { useStore } from './data/store';
import { Icon } from './components/ui';
import { Home } from './screens/Home';
import { TemplateEditor, WorkoutList } from './screens/Workouts';
import { ActiveWorkout, RestTimerBar } from './screens/ActiveWorkout';
import { SessionDetail, StartWorkout, Summary } from './screens/Session';
import { AnalysisScreen } from './screens/Analysis';
import { CoachScreen, generateReport } from './screens/Coach';
import { SettingsScreen } from './screens/Settings';
import { Setup } from './screens/Setup';
import { WeeklyCheckInScreen } from './screens/WeeklyCheckIn';
import { PhotosScreen } from './screens/Photos';
import { OneOffScreen } from './screens/OneOff';
import { addDays, minutesOf, ymd } from './engine/dates';
import { ensureWeeklyTargets, weeklyCheckInDue } from './data/plan';
import { backupToGist } from './data/backup';
import { notify } from './alerts';
import { syncPush, useRestPush } from './push';

function useHashRoute(): [string, (r: string) => void] {
  const read = () => window.location.hash.replace(/^#\/?/, '') || 'home';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = useCallback((r: string) => {
    if (read() === r) return;
    window.location.hash = `/${r}`;
    window.scrollTo(0, 0);
  }, []);
  return [route, go];
}

/** Daily housekeeping: phase transitions, reminders, and the weekly coach report. */
function useBackgroundChecks() {
  useEffect(() => {
    const check = async () => {
      const s = useStore.getState();
      // A restart booked for today (or a day that passed while the app was closed) happens now.
      if (s.settings.restartOn && s.settings.restartOn <= ymd()) s.restartFromToday(s.settings.restartOn);
      // Asked on 24 Nov 2026 to start again at week 1 that day: applied once, on the first open up to the 26th.
      const ONE_OFF = 'week1-2026-11-24';
      if (s.settings.onboarded && !(s.settings.restartsApplied ?? []).includes(ONE_OFF) && ymd() >= '2026-11-24' && ymd() <= '2026-11-26') {
        s.restartFromToday();
        useStore.getState().setSettings({ restartsApplied: [...(s.settings.restartsApplied ?? []), ONE_OFF] });
      }
      // Asked on 28 Dec 2026, after Christmas and two warm-up sessions: week 1 again from that Monday. Applied once, on
      // the first open that week, and always dated from the Monday even if the phone picks it up a day or two later.
      const AFTER_XMAS = 'week1-2026-12-28';
      const s28 = useStore.getState().settings;
      if (s28.onboarded && !(s28.restartsApplied ?? []).includes(AFTER_XMAS) && ymd() >= '2026-12-28' && ymd() <= '2027-01-03') {
        s.restartFromToday('2026-12-28');
        useStore.getState().setSettings({ restartsApplied: [...(s28.restartsApplied ?? []), AFTER_XMAS] });
      }
      // Asked on 29 Dec 2026: Monday became a rest day, so Upper moves to Tuesday and Lower to Wednesday, that week only.
      // Applied once, up to the Wednesday, and only while the split still has Upper and Lower on Monday and Tuesday.
      const MOVED = 'moved-2026-12-29';
      const sm = useStore.getState();
      if (sm.settings.onboarded && !(sm.settings.restartsApplied ?? []).includes(MOVED) && ymd() >= '2026-12-29' && ymd() <= '2026-12-30') {
        const nameOn = (day: number) => sm.templates.find(t => t.id === sm.settings.schedule[day])?.name ?? '';
        if (/upper/i.test(nameOn(1)) && /lower/i.test(nameOn(2)) && !sm.settings.schedule[3]) {
          sm.setOverride('2026-12-28', null);
          sm.setOverride('2026-12-29', sm.settings.schedule[1]);
          sm.setOverride('2026-12-30', sm.settings.schedule[2]);
        }
        useStore.getState().setSettings({ restartsApplied: [...(useStore.getState().settings.restartsApplied ?? []), MOVED] });
      }
      // Asked on 14 Dec 2026: a workout started by mistake was stuck "in progress". Cleared once, on the first open
      // up to the 17th, and only if it was started before that request, so a real workout started later is never touched.
      const STUCK = 'discard-stuck-2026-12-14';
      const st = useStore.getState();
      if (st.settings.onboarded && !(st.settings.restartsApplied ?? []).includes(STUCK) && ymd() <= '2026-12-17') {
        if (st.active && st.active.session.startedAt < Date.UTC(2026, 11, 14, 22, 0)) st.discardWorkout();
        useStore.getState().setSettings({ restartsApplied: [...(useStore.getState().settings.restartsApplied ?? []), STUCK] });
      }
      s.tickPhases();
      ensureWeeklyTargets(useStore.getState());
      void syncPush();
      // With Promise on screen, Home already asks for these; a pop-up on opening the app only gets in the way.
      const unseen = document.visibilityState !== 'visible' && !s.settings.pushOn;
      const now = new Date();
      const today = ymd(now);
      const min = now.getHours() * 60 + now.getMinutes();
      const ci = s.checkIns[today];
      const off = s.eventToday();
      const quiet = !!off && off.type !== 'sore'; // ill or away: no reminders

      if (unseen && !quiet && min >= minutesOf(s.settings.weighInTime) && ci?.bodyweight == null && !ci?.weighInMissed && s.notified.weight !== today) {
        s.markNotified('weight', today);
        const who = s.profile.name?.trim() || 'you';
        void notify(dayPart(now) === 'morning' ? 'Good morning — log your weight' : 'Did you weigh in this morning?', `Future ${who} weighs in every morning. One tap.`, 'weigh-in');
      }
      if (unseen && !quiet && weeklyCheckInDue(s, today) && min >= 9 * 60 && s.notified.checkin !== today) {
        s.markNotified('checkin', today);
        void notify('Sunday check-in', "Waist, photos and next week's targets — 2 minutes.", 'checkin');
      }
      // Weekly safety-net backup if the user set up GitHub and hasn't backed up in 7 days.
      if (s.settings.gistToken && navigator.onLine && (!s.settings.lastBackupAt || Date.now() - s.settings.lastBackupAt > 7 * 86_400_000) && s.notified.backup !== today) {
        s.markNotified('backup', today);
        try {
          const id = await backupToGist(s.settings.gistToken, s.exportData(), s.settings.gistId);
          useStore.getState().setSettings({ gistId: id, lastBackupAt: Date.now() });
        } catch { /* retry tomorrow */ }
      }
      const weekOf = addDays(today, -6);
      const due = now.getDay() === s.settings.coachDay && min >= minutesOf(s.settings.coachTime);
      if (due && !s.reports.some(r => r.weekStart === weekOf) && s.notified.coach !== today) {
        s.markNotified('coach', today);
        try {
          await generateReport();
          void notify('Your weekly coach report is ready', 'See what to change for the week ahead.', 'coach');
        } catch { /* try again next open */ }
      }
    };
    void check();
    const t = setInterval(check, 60_000);
    const onVis = () => document.visibilityState === 'visible' && void check();
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, []);
}

const TABS: { id: string; label: string; icon: Parameters<typeof Icon>[0]['name']; match: (r: string) => boolean }[] = [
  { id: 'home', label: 'Home', icon: 'home', match: r => r === 'home' },
  { id: 'workouts', label: 'Workouts', icon: 'dumbbell', match: r => /^(workouts|edit|session|start|summary)/.test(r) },
  { id: 'progress', label: 'Progress', icon: 'chart', match: r => r === 'progress' || r === 'photos' },
  { id: 'coach', label: 'Coach', icon: 'coach', match: r => r === 'coach' || r === 'checkin' },
  { id: 'settings', label: 'Settings', icon: 'settings', match: r => r === 'settings' || r === 'setup' },
];

/** The bar shown on every screen while a workout is open: resume it, or cancel one started by mistake. */
function ActiveBanner({ go }: { go: (r: string) => void }) {
  const s = useStore();
  const [ask, setAsk] = useState(false);
  if (!s.active) return null;
  const ticked = s.active.session.exercises.flatMap(e => e.sets).filter(x => x.completed && !x.warmup).length;
  const started = new Date(s.active.session.startedAt);
  const when = ymd(started) === ymd() ? '' : ` · started ${started.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}`;
  if (ask) return (
    <div className="card stack" style={{ marginBottom: 12, gap: 8 }}>
      <p className="small">{ticked ? `Cancel this workout? The ${ticked} set${ticked === 1 ? '' : 's'} you ticked won't be saved.` : "Cancel this workout? Nothing's been ticked, so nothing is lost."}</p>
      <div className="row">
        <button className="btn danger grow" onClick={() => { s.discardWorkout(); setAsk(false); }}>Yes, cancel it</button>
        <button className="btn grow" onClick={() => setAsk(false)}>Keep it</button>
      </div>
    </div>
  );
  return (
    <div className="row" style={{ marginBottom: 12, gap: 8 }}>
      <button className="btn primary grow" onClick={() => go('workout')}>Workout in progress{when} — resume</button>
      <button className="btn sm" onClick={() => setAsk(true)} aria-label="Cancel the workout in progress">Cancel</button>
    </div>
  );
}

export default function App() {
  const [route, go] = useHashRoute();
  const onboarded = useStore(s => s.settings.onboarded);
  const active = useStore(s => !!s.active);
  const resting = useStore(s => !!s.timer);
  useBackgroundChecks();
  useRestPush();

  if (!onboarded) return <div className="app"><Setup first go={go} /></div>;

  const [head, arg] = [route.split('/')[0], route.split('/').slice(1).join('/')];
  const inWorkout = head === 'workout' && active;

  let screen;
  switch (head) {
    case 'workouts': screen = <WorkoutList go={go} />; break;
    case 'edit': screen = <TemplateEditor key={arg} id={arg} go={go} />; break;
    case 'start': screen = <StartWorkout templateId={arg} go={go} />; break;
    case 'workout': screen = active ? <ActiveWorkout go={go} /> : <Home go={go} />; break;
    case 'summary': screen = <Summary id={arg} go={go} />; break;
    case 'session': screen = <SessionDetail key={arg} id={arg} go={go} />; break;
    case 'progress': screen = <AnalysisScreen go={go} />; break;
    case 'coach': screen = <CoachScreen go={go} />; break;
    case 'settings': screen = <SettingsScreen go={go} />; break;
    case 'setup': screen = <Setup go={go} />; break;
    case 'checkin': screen = <WeeklyCheckInScreen go={go} />; break;
    case 'photos': screen = <PhotosScreen go={go} />; break;
    case 'oneoff': screen = <OneOffScreen go={go} />; break;
    default: screen = <Home go={go} />;
  }

  return (
    <>
      <div className={`app ${inWorkout ? 'workout' : ''} ${active && resting && !inWorkout ? 'with-timer' : ''}`}>
        {active && !inWorkout && <ActiveBanner go={go} />}
        {screen}
      </div>
      {active && resting && !inWorkout && <RestTimerBar aboveNav />}
      {!inWorkout && (
        <nav className="nav" aria-label="Main">
          <div className="nav-inner">
            {TABS.map(t => (
              <button key={t.id} className={t.match(head) ? 'on' : ''} onClick={() => go(t.id)} aria-current={t.match(head) ? 'page' : undefined}>
                <Icon name={t.icon} />{t.label}
              </button>
            ))}
          </div>
        </nav>
      )}
    </>
  );
}
