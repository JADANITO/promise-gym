import { createECDH, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error no types
import * as ece from 'http_ece';
import { localParts, morningMessage, nextAt, type Morning } from '../src/morning';
import { b64u, encrypt, makeVapidKeys, unb64u, vapidHeader } from '../src/webpush';

const TZ = 'Europe/London';
const iso = (ms: number) => new Date(ms).toISOString();

describe('morning reminder', () => {
  it('is the next 07:30 on the clock there, in winter and summer', () => {
    expect(iso(nextAt(Date.parse('2026-12-28T06:00:00Z'), '07:30', TZ))).toBe('2026-12-28T07:30:00.000Z');
    expect(iso(nextAt(Date.parse('2026-12-28T07:30:00Z'), '07:30', TZ))).toBe('2026-12-29T07:30:00.000Z');
    expect(iso(nextAt(Date.parse('2027-06-10T12:00:00Z'), '07:30', TZ))).toBe('2027-06-11T06:30:00.000Z');
  });
  it('stays at 07:30 across both clock changes', () => {
    expect(iso(nextAt(Date.parse('2027-03-27T07:30:00Z'), '07:30', TZ))).toBe('2027-03-28T06:30:00.000Z');
    expect(iso(nextAt(Date.parse('2027-10-30T06:30:00Z'), '07:30', TZ))).toBe('2027-10-31T07:30:00.000Z');
  });
  it("names the day's workout, and says nothing once done or on days off", () => {
    const m: Morning = { time: '07:30', tz: TZ, gym: { '2026-12-29': 'Lower', '2026-12-30': '' }, quiet: ['2027-01-01'], done: '2026-12-31' };
    expect(morningMessage(m, '2026-12-29')!.body).toContain('Gym today: Lower.');
    expect(morningMessage(m, '2026-12-30')!.body).toContain('Rest day');
    expect(morningMessage(m, '2027-02-01')!.body).toBe("Then add yesterday's calories. Rebuild Week has the rest of your day.");
    expect(morningMessage(m, '2026-12-31')).toBeNull();
    expect(morningMessage(m, '2027-01-01')).toBeNull();
    expect(localParts(Date.parse('2027-06-10T23:30:00Z'), TZ)).toEqual({ date: '2027-06-11', min: 30 });
  });
});

describe('web push', () => {
  it('encrypts so a standard receiver can read it', async () => {
    const phone = createECDH('prime256v1'); phone.generateKeys(); const auth = randomBytes(16);
    const body = await encrypt({ endpoint: 'https://x', keys: { p256dh: b64u(phone.getPublicKey()), auth: b64u(auth) } }, '{"title":"Rest over · é"}');
    expect(ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: phone, authSecret: auth }).toString()).toBe('{"title":"Rest over · é"}');
  });
  it('signs a token the published key verifies', async () => {
    const keys = await makeVapidKeys();
    const h = await vapidHeader('https://web.push.apple.com/abc', keys, 'https://example.com/');
    const [, t, k] = h.match(/^vapid t=(.+), k=(.+)$/)!;
    const [a, b, sig] = t.split('.');
    const pub = await crypto.subtle.importKey('raw', unb64u(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, unb64u(sig), new TextEncoder().encode(`${a}.${b}`))).toBe(true);
    const claims = JSON.parse(new TextDecoder().decode(unb64u(b)));
    expect(claims.aud).toBe('https://web.push.apple.com');
    expect(claims.exp - Date.now() / 1000).toBeLessThan(24 * 3600);
  });
});
