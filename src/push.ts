/**
 * Alerts that arrive while Promise is closed or another app is open. An iPhone freezes a web app the moment you leave
 * it, so the phone hands its timers to a tiny server (server/), which sends the alert back at the right moment.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import type { Store } from './data/store';
import { useStore } from './data/store';
import { addDays, ymd } from './engine/dates';
import { eventOn, plannedFor } from './engine/schedule';

/** Empty until the server is up: everything here, Settings card included, stays hidden. */
export const PUSH_SERVER: string = import.meta.env.VITE_PUSH_SERVER ?? '';

/** Shorter timers (superset switches) aren't worth leaving the app for. */
const MIN_REST_SEC = 30;
/** Still watching the timer this close to the end: the beep does the job. */
const WATCHING_MS = 3500;
const SENT = 'promise-push-sent';

const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

async function call(method: string, path: string, body?: object): Promise<Response> {
  // No content type: a plain request goes out in one trip, which matters when the app is being closed.
  const r = await fetch(PUSH_SERVER + path, { method, keepalive: true, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`Server said ${r.status}`);
  return r;
}

export function pushProblem(): 'none' | 'homescreen' | 'unsupported' | 'blocked' {
  const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const installed = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  if (iPhone && !installed) return 'homescreen';
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  return Notification.permission === 'denied' ? 'blocked' : 'none';
}

async function subscription(): Promise<PushSubscription> {
  const reg = await navigator.serviceWorker.ready;
  const have = await reg.pushManager.getSubscription();
  if (have) return have;
  const { key } = (await (await call('GET', '/key')).json()) as { key: string };
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64(key) });
}

/** Must run from a tap: that's when an iPhone allows the question. */
export async function turnOnPush(): Promise<'on' | 'blocked'> {
  if ((await Notification.requestPermission()) !== 'granted') return 'blocked';
  const id = useStore.getState().settings.pushId ?? newId();
  await call('PUT', `/phone/${id}/sub`, (await subscription()).toJSON());
  remember({});
  useStore.getState().setSettings({ pushOn: true, pushId: id });
  await syncPush();
  return 'on';
}

export async function turnOffPush() {
  const id = useStore.getState().settings.pushId;
  useStore.getState().setSettings({ pushOn: false, pushId: undefined });
  remember({});
  if (id) await call('DELETE', `/phone/${id}`).catch(() => { /* it forgets the phone once the subscription is gone */ });
  await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
}

export async function testPush() {
  await call('POST', `/phone/${useStore.getState().settings.pushId}/rest`, { id: 'test', inMs: 10_000, title: 'Rest over: next set', body: 'Test alert. This is what you get between sets.' });
}

/** What the server needs for the morning reminder: the time, and what the next three weeks look like. */
export function morningPlan(s: Pick<Store, 'settings' | 'templates' | 'lifeEvents' | 'checkIns'>, today: string, tz: string) {
  const days = Array.from({ length: 21 }, (_, i) => addDays(today, i));
  const off = (d: string) => { const e = eventOn(s.lifeEvents, d); return !!e && e.type !== 'sore'; };
  const ci = s.checkIns[today];
  return {
    time: s.settings.weighInTime, tz,
    gym: Object.fromEntries(days.map(d => [d, s.templates.find(t => t.id === plannedFor(s.settings, d, s.lifeEvents))?.name ?? ''])),
    quiet: days.filter(off),
    done: ci?.bodyweight != null || ci?.weighInMissed ? today : undefined,
  };
}

const remember = (v: { sub?: string; morning?: string }) => { try { localStorage.setItem(SENT, JSON.stringify(v)); } catch { /* private mode */ } };
const remembered = (): { sub?: string; morning?: string } => { try { return JSON.parse(localStorage.getItem(SENT) ?? '{}'); } catch { return {}; } };

/** Runs on opening the app and every minute: sends only what changed. */
export async function syncPush() {
  const s = useStore.getState(), id = s.settings.pushId;
  if (!PUSH_SERVER || !s.settings.pushOn || !id || pushProblem() !== 'none') return;
  try {
    const sent = remembered();
    const sub = JSON.stringify((await subscription()).toJSON());
    if (sub !== sent.sub) { await call('PUT', `/phone/${id}/sub`, JSON.parse(sub)); sent.sub = sub; sent.morning = undefined; }
    const plan = morningPlan(s, ymd(), Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (JSON.stringify(plan) !== sent.morning) { await call('PUT', `/phone/${id}/morning`, plan); sent.morning = JSON.stringify(plan); }
    remember(sent);
  } catch { /* offline: tried again in a minute */ }
}

/** Whether this rest's alert is booked, for the line under the timer. */
export const usePushState = create<{ state: 'off' | 'booked' | 'failed' }>(() => ({ state: 'off' }));

/** Books the alert for each rest, and takes it back when the rest is skipped, moved, paused or watched to the end. */
export function useRestPush() {
  const id = useStore(s => (PUSH_SERVER && s.settings.pushOn ? s.settings.pushId : undefined));
  const endAt = useStore(s => (s.active ? s.timer?.endAt ?? null : null));
  const total = useStore(s => s.timer?.total ?? 0);
  const label = useStore(s => s.timer?.label ?? '');

  useEffect(() => {
    usePushState.setState({ state: 'off' });
    if (!id || endAt == null || total < MIN_REST_SEC || endAt - Date.now() < WATCHING_MS) return;
    const rest = `rest-${endAt}`;
    let live = true;
    let booking: Promise<void> | null = null;
    const book = () => {
      if (booking || !live) return;
      booking = call('POST', `/phone/${id}/rest`, { id: rest, inMs: Math.max(0, endAt - Date.now()), title: 'Rest over: next set', body: label })
        .then(() => { if (live) usePushState.setState({ state: 'booked' }); })
        .catch(() => { remember({}); if (live) usePushState.setState({ state: 'failed' }); });
    };
    const cancel = () => {
      if (!booking || Date.now() > endAt - 500) return;
      void booking.then(() => call('DELETE', `/phone/${id}/rest/${rest}`)).catch(() => { /* it just arrives */ });
    };
    // A short pause so tapping +15s three times books once; leaving the app books straight away.
    const soon = setTimeout(book, 400);
    const onHide = () => { if (document.visibilityState === 'hidden') book(); };
    document.addEventListener('visibilitychange', onHide);
    const watching = setTimeout(() => { if (document.visibilityState === 'visible') cancel(); }, endAt - Date.now() - WATCHING_MS);
    return () => {
      live = false;
      clearTimeout(soon); clearTimeout(watching);
      document.removeEventListener('visibilitychange', onHide);
      cancel();
    };
  }, [id, endAt, total, label]);
}
