/**
 * Promise's alert server. A phone that isn't showing Promise can't run its timers, so the phone hands each one over:
 * "tell me in 90 seconds" and "remind me every morning at 07:30". One Durable Object per phone, with an alarm.
 * It stores the phone's push address, the next alert's text, and up to three weeks of workout names. Nothing else.
 */
import { DurableObject } from 'cloudflare:workers';
import { localParts, morningMessage, nextAt, type Morning } from './morning';
import { makeVapidKeys, push, type Sub, type VapidKeys } from './webpush';

interface Env { PHONE: DurableObjectNamespace<Phone>; KEYS: DurableObjectNamespace<Keys>; SITES: string; PUSH_HOSTS: string }
interface Rest { id: string; at: number; title: string; body: string }

const SUBJECT = 'https://jadanito.github.io/promise-gym/';
/** Sent this much early, to cover the trip to the phone. */
const TRAVEL_MS = 1000;

/** The server's own signing keys: made on first use and kept here, so there is no secret to copy about. */
export class Keys extends DurableObject<Env> {
  async get(): Promise<VapidKeys> {
    return this.ctx.blockConcurrencyWhile(async () => {
      let k = await this.ctx.storage.get<VapidKeys>('vapid');
      if (!k) { k = await makeVapidKeys(); await this.ctx.storage.put('vapid', k); }
      return k;
    });
  }
}

export class Phone extends DurableObject<Env> {
  async subscribe(sub: Sub) { await this.ctx.storage.put('sub', sub); }

  async setMorning(m: Morning | null) {
    if (!m) await this.ctx.storage.delete(['morning', 'morningAt']);
    else await this.ctx.storage.put({ morning: m, morningAt: nextAt(Date.now(), m.time, m.tz) });
    await this.plan();
  }

  async setRest(r: { id: string; inMs: number; title: string; body: string }): Promise<boolean> {
    if (!(await this.ctx.storage.get('sub'))) return false;
    await this.ctx.storage.put<Rest>('rest', { id: r.id, title: r.title, body: r.body, at: Date.now() + Math.max(0, r.inMs - TRAVEL_MS) });
    await this.plan();
    return true;
  }

  /** Only cancels the rest it names, so a late "cancel" can't remove the next set's alert. */
  async cancelRest(id: string) {
    if ((await this.ctx.storage.get<Rest>('rest'))?.id === id) await this.ctx.storage.delete('rest');
    await this.plan();
  }

  async forget() { await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); }

  /** One alarm per object, so it's always set to whichever alert comes first. */
  private async plan() {
    const rest = await this.ctx.storage.get<Rest>('rest'), morning = await this.ctx.storage.get<number>('morningAt');
    const next = Math.min(rest?.at ?? Infinity, morning ?? Infinity);
    if (Number.isFinite(next)) await this.ctx.storage.setAlarm(next); else await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    const now = Date.now();
    const rest = await this.ctx.storage.get<Rest>('rest');
    if (rest && rest.at <= now + 50) {
      await this.ctx.storage.delete('rest');
      // More than 30 seconds late is worse than nothing: the next set has already started.
      if (now - rest.at < 30_000) await this.send({ title: rest.title, body: rest.body, tag: 'rest-timer' }, 60, 'rest');
    }
    const m = await this.ctx.storage.get<Morning>('morning'), at = await this.ctx.storage.get<number>('morningAt');
    if (m && at != null && at <= now + 50) {
      await this.ctx.storage.put('morningAt', nextAt(now, m.time, m.tz));
      const msg = morningMessage(m, localParts(at, m.tz).date);
      if (msg) await this.send({ ...msg, tag: 'weigh-in' }, 4 * 3600, 'morning');
    }
    await this.plan();
  }

  async send(msg: { title: string; body: string; tag: string }, ttl: number, topic: string): Promise<number> {
    const sub = await this.ctx.storage.get<Sub>('sub');
    if (!sub) return 0;
    const keys = await this.env.KEYS.get(this.env.KEYS.idFromName('keys')).get();
    try {
      const r = await push(sub, keys, SUBJECT, msg, { ttl, topic });
      if (r.gone) await this.forget();
      return r.status;
    } catch { return 0; }
  }
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s);

function readSub(v: any, hosts: string[]): Sub | null {
  try {
    const u = new URL(v.endpoint);
    // Only real push services, so this can't be used to make requests to anywhere else.
    if (!hosts.some(h => u.host === h || (u.protocol === 'https:' && u.hostname.endsWith('.' + h)))) return null;
    if (!/^[\w-]{80,100}$/.test(v.keys.p256dh) || !/^[\w-]{16,40}$/.test(v.keys.auth) || v.endpoint.length > 1000) return null;
    return { endpoint: v.endpoint, keys: { p256dh: v.keys.p256dh, auth: v.keys.auth } };
  } catch { return null; }
}

function readMorning(v: any): Morning | null {
  if (!v || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time)) return null;
  try { new Intl.DateTimeFormat('en-GB', { timeZone: v.tz }); } catch { return null; }
  const gym: Record<string, string> = {};
  for (const [d, n] of Object.entries(v.gym ?? {}).slice(0, 40)) if (isDate(d)) gym[d] = text(n, 40);
  return { time: v.time, tz: text(v.tz, 60), gym, quiet: (Array.isArray(v.quiet) ? v.quiet : []).filter(isDate).slice(0, 40), done: isDate(v.done) ? v.done : undefined };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get('Origin') ?? '';
    const ok = env.SITES.split(',').includes(origin);
    const cors: Record<string, string> = ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
    const say = (o: object, status = 200) => Response.json(o, { status, headers: cors });
    if (!ok) return say({ error: 'Promise only' }, 403);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const [, kind, id, what, restId] = new URL(req.url).pathname.split('/');
    if (kind === 'key' && req.method === 'GET') return say({ key: (await env.KEYS.get(env.KEYS.idFromName('keys')).get()).publicKey });
    // The phone's id is long and random, and works as its password.
    if (kind !== 'phone' || !/^[a-z0-9]{32}$/.test(id ?? '')) return say({ error: 'not found' }, 404);
    const phone = env.PHONE.get(env.PHONE.idFromName(id));
    if (req.method === 'DELETE') {
      if (what === 'rest') await phone.cancelRest(restId ?? ''); else if (!what) await phone.forget(); else return say({ error: 'not found' }, 404);
      return say({ ok: true });
    }
    const raw = await req.text();
    let v: any = {};
    try { v = raw.length > 8000 ? null : raw ? JSON.parse(raw) : {}; } catch { v = null; }
    if (!v || typeof v !== 'object') return say({ error: 'bad request' }, 400);

    if (what === 'sub' && req.method === 'PUT') {
      const sub = readSub(v, env.PUSH_HOSTS.split(','));
      if (!sub) return say({ error: 'bad subscription' }, 400);
      await phone.subscribe(sub);
      return say({ ok: true });
    }
    if (what === 'morning' && req.method === 'PUT') {
      const m = v.off ? null : readMorning(v);
      if (!m && !v.off) return say({ error: 'bad request' }, 400);
      await phone.setMorning(m);
      return say({ ok: true });
    }
    if (what === 'rest' && req.method === 'POST') {
      const inMs = Number(v.inMs);
      if (!(inMs >= 0 && inMs <= 3_600_000) || !text(v.id, 40)) return say({ error: 'bad request' }, 400);
      const set = await phone.setRest({ id: text(v.id, 40), inMs, title: text(v.title, 80), body: text(v.body, 200) });
      return set ? say({ ok: true }) : say({ error: 'not subscribed' }, 409);
    }
    return say({ error: 'not found' }, 404);
  },
};
